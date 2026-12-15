import { createHash } from 'node:crypto';
import { parentPort } from 'node:worker_threads';

type Bytes = Uint8Array;

interface RevisionAddress {
  partName: string;
  kind: string;
  id: string;
  author: string;
  date: string;
}

function revisionKey(revision: RevisionAddress) {
  return [
    revision.partName,
    revision.kind,
    revision.id,
    revision.author,
    revision.date,
  ].join('\u001f');
}

async function readRevisionAddresses(bytes: Bytes): Promise<RevisionAddress[]> {
  const { readOoxmlPackage } = await import('@docx-editor.dev/core/store');
  const opened = readOoxmlPackage(bytes);
  if (!opened.ok) throw new Error('editor_operation_failed');
  const revisions: RevisionAddress[] = [];
  const walk = (node: any, partName: string) => {
    if (!node || node.kind === 'textValue') return;
    if (node.localName === 'ins' || node.localName === 'del') {
      const attribute = (name: string) =>
        node.attributes.find(
          (candidate: any) =>
            candidate.namespaceUri ===
              'http://schemas.openxmlformats.org/wordprocessingml/2006/main' &&
            candidate.localName === name,
        )?.value;
      revisions.push({
        partName,
        kind: node.localName === 'ins' ? 'insert' : 'delete',
        id: attribute('id'),
        author: attribute('author'),
        date: attribute('date'),
      });
    }
    for (const child of node.children ?? []) walk(child, partName);
  };
  for (const [partName, part] of opened.package.parts) {
    if (!partName.startsWith('/word/') || !partName.endsWith('.xml')) continue;
    walk(part.root, partName);
  }
  return revisions;
}

async function automationState(bytes: Bytes) {
  const { createServerAutomationHost } =
    await import('@docx-editor.dev/core/automation');
  const opened = createServerAutomationHost(bytes);
  if (!opened.ok) throw new Error('editor_operation_failed');
  const host = opened.host as any;
  const read = () => {
    const document = host.execute({ operations: [{ op: 'getDocument' }] })
      .results[0].value.handle;
    const body = host.execute({ operations: [{ op: 'getBody', document }] })
      .results[0].value.handle;
    const revisions = host.execute({
      operations: [{ op: 'getRevisions', body }],
    }).results[0].value.handles;
    const reads = host.execute({
      operations: revisions.flatMap((revision: unknown) => [
        { op: 'getRevisionType', revision },
        { op: 'getRevisionAuthor', revision },
        { op: 'getRevisionDate', revision },
        { op: 'getRevisionRange', revision },
      ]),
    });
    if (!reads.ok) throw new Error('editor_operation_failed');
    const entries = revisions.map((revision: unknown, index: number) => {
      const base = index * 4;
      const span = reads.results[base + 3].value.span;
      const paragraphIds = host.execute({
        operations: [
          { op: 'getParagraphId', paragraph: span.start.paragraph },
          { op: 'getParagraphId', paragraph: span.end.paragraph },
        ],
      });
      if (!paragraphIds.ok) throw new Error('editor_operation_failed');
      return {
        handle: revision,
        kind: String(reads.results[base].value.text).toLowerCase(),
        author: reads.results[base + 1].value.text,
        date: reads.results[base + 2].value.text,
        startParagraphId: paragraphIds.results[0].value.text,
        startOffset: span.start.offset,
        endParagraphId: paragraphIds.results[1].value.text,
        endOffset: span.end.offset,
      };
    });
    return { body, revisions, entries };
  };
  return { host, read };
}

async function structuralEntries(bytes: Bytes) {
  const addresses = await readRevisionAddresses(bytes);
  const { host, read } = await automationState(bytes);
  try {
    const state = read();
    if (state.entries.length !== addresses.length)
      throw new Error('editor_operation_failed');
    return state.entries.map((entry: any, index: number) => {
      const address = addresses[index]!;
      if (
        address.kind !== entry.kind ||
        address.author !== entry.author ||
        address.date !== entry.date
      )
        throw new Error('editor_operation_failed');
      return {
        ...entry,
        id: address.id,
        partName: address.partName,
      };
    });
  } finally {
    host.dispose?.();
  }
}

function deterministicUuid(value: string) {
  const hex = createHash('sha256').update(value).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

async function listChanges(job: any) {
  const entries = await structuralEntries(new Uint8Array(job.bytes));
  const byPart = new Map<string, any[]>();
  for (const entry of entries) {
    const list = byPart.get(entry.partName) ?? [];
    list.push({
      kind: entry.kind,
      id: entry.id,
      author: entry.author,
      date: entry.date,
      startParagraphId: entry.startParagraphId,
      startOffset: entry.startOffset,
      endParagraphId: entry.endParagraphId,
      endOffset: entry.endOffset,
    });
    byPart.set(entry.partName, list);
  }
  return [...byPart].map(([partName, revisions]) => {
    const revisionAnchor = { v: 1, partName, revisions };
    return {
      changeId: deterministicUuid(JSON.stringify(revisionAnchor)),
      status: 'pending',
      revisionAnchor,
    };
  });
}

function sameRevision(left: any, right: any) {
  return (
    left.partName === right.partName &&
    left.kind === right.kind &&
    left.id === right.id &&
    left.author === right.author &&
    left.date === right.date &&
    left.startParagraphId === right.startParagraphId &&
    left.startOffset === right.startOffset &&
    left.endParagraphId === right.endParagraphId &&
    left.endOffset === right.endOffset
  );
}

async function resolveChanges(job: any) {
  const bytes = new Uint8Array(job.bytes);
  const { host, read } = await automationState(bytes);
  try {
    const addresses = await readRevisionAddresses(bytes);
    const state = read();
    if (state.entries.length !== addresses.length)
      throw new Error('editor_operation_failed');
    const entries = state.entries.map((entry: any, index: number) => ({
      ...entry,
      id: addresses[index]!.id,
      partName: addresses[index]!.partName,
    }));
    const used = new Set<number>();
    const handles: unknown[] = [];
    for (const wanted of job.revisionAnchor.revisions) {
      const matches = entries
        .map((entry: any, index: number) => ({ entry, index }))
        .filter(
          ({ entry, index }: { entry: any; index: number }) =>
            !used.has(index) &&
            sameRevision(
              { ...wanted, partName: job.revisionAnchor.partName },
              entry,
            ),
        );
      if (matches.length === 0) throw new Error('editor_anchor_not_found');
      if (matches.length > 1) throw new Error('editor_anchor_ambiguous');
      used.add(matches[0]!.index);
      handles.push(matches[0]!.entry.handle);
    }
    const decision = host.execute({
      operations: [
        {
          op: 'resolveRevisionBatch',
          body: state.body,
          action: job.action,
          revisions: handles,
        },
      ],
    });
    if (!decision.ok || decision.results[0].status !== 'ok')
      throw new Error('editor_operation_failed');
    const result = decision.results[0].value.result;
    if (!result || result.skipped.length !== 0)
      throw new Error('editor_operation_failed');
    const saved = host.save();
    if (!saved.ok) throw new Error('editor_operation_failed');
    return { bytes: saved.bytes };
  } finally {
    host.dispose?.();
  }
}

async function applySuggestions(job: any) {
  const bytes = new Uint8Array(job.bytes);
  const before = await readRevisionAddresses(bytes);
  const beforeKeys = new Set(before.map(revisionKey));
  const { DocxEditor } = await import('@docx-editor.dev/editor-api');
  const runtime = await DocxEditor.createServer(bytes, { author: job.author });
  let saved: Bytes;
  try {
    await runtime.run(async (context: any) => {
      context.document.changeTrackingMode = 'TrackMineOnly';
      for (const substitution of job.substitutions) {
        const matches = context.document.body.search(substitution.find, {
          matchCase: true,
        });
        matches.load('items');
        await context.sync();
        if (matches.items.length !== 1)
          throw new Error('editor_operation_failed');
        matches.items[0].insertText(substitution.replace, 'Replace');
        await context.sync();
      }
    });
    saved = await runtime.save();
  } finally {
    runtime.dispose();
  }

  const after = await readRevisionAddresses(saved);
  const difference = after.filter(
    (revision) => !beforeKeys.has(revisionKey(revision)),
  );
  const { createServerAutomationHost } =
    await import('@docx-editor.dev/core/automation');
  const opened = createServerAutomationHost(saved);
  if (!opened.ok) throw new Error('editor_operation_failed');
  const host = opened.host as any;
  try {
    const document = host.execute({ operations: [{ op: 'getDocument' }] })
      .results[0].value.handle;
    const body = host.execute({ operations: [{ op: 'getBody', document }] })
      .results[0].value.handle;
    const handles = host.execute({ operations: [{ op: 'getRevisions', body }] })
      .results[0].value.handles;
    const reads = host.execute({
      operations: handles.flatMap((revision: unknown) => [
        { op: 'getRevisionType', revision },
        { op: 'getRevisionAuthor', revision },
        { op: 'getRevisionDate', revision },
        { op: 'getRevisionRange', revision },
      ]),
    });
    const entries = [];
    for (let index = 0; index < after.length; index += 1) {
      const address = after[index]!;
      if (
        !difference.some(
          (candidate) => revisionKey(candidate) === revisionKey(address),
        )
      )
        continue;
      const base = index * 4;
      const span = reads.results[base + 3].value.span;
      const paragraphIds = host.execute({
        operations: [
          { op: 'getParagraphId', paragraph: span.start.paragraph },
          { op: 'getParagraphId', paragraph: span.end.paragraph },
        ],
      });
      entries.push({
        kind: address.kind,
        id: address.id,
        author: address.author,
        date: address.date,
        startParagraphId: paragraphIds.results[0].value.text,
        startOffset: span.start.offset,
        endParagraphId: paragraphIds.results[1].value.text,
        endOffset: span.end.offset,
      });
    }
    return {
      bytes: saved,
      revisionAnchor: {
        v: 1,
        partName: difference[0]?.partName ?? '/word/document.xml',
        revisions: entries,
      },
    };
  } finally {
    host.dispose();
  }
}

async function execute(job: any): Promise<unknown> {
  if (job.operation === 'applySuggestions') return applySuggestions(job);
  if (job.operation === 'listChanges') return listChanges(job);
  if (job.operation === 'resolveChanges') return resolveChanges(job);
  if (job.operation === 'save') {
    const { DocxEditor } = await import('@docx-editor.dev/editor-api');
    const runtime = await DocxEditor.createServer(new Uint8Array(job.bytes), {
      author: job.author ?? 'Lexon editor',
    });
    try {
      return { bytes: await runtime.save() };
    } finally {
      runtime.dispose();
    }
  }
  throw new Error('editor_operation_failed');
}

parentPort?.on('message', (job: any) => {
  void execute(job)
    .then((result: any) => {
      const transfer: ArrayBuffer[] = [];
      if (result?.bytes instanceof Uint8Array)
        transfer.push(result.bytes.buffer as ArrayBuffer);
      parentPort?.postMessage({ jobId: job.jobId, ok: true, result }, transfer);
    })
    .catch((error) => {
      const code =
        error instanceof Error &&
        ['editor_anchor_not_found', 'editor_anchor_ambiguous'].includes(
          error.message,
        )
          ? error.message
          : 'editor_operation_failed';
      parentPort?.postMessage({ jobId: job.jobId, ok: false, code });
    });
});
