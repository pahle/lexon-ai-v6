import { createHash } from 'node:crypto';
import { parentPort } from 'node:worker_threads';
import { strFromU8, unzipSync } from 'fflate';
import { XMLValidator } from 'fast-xml-parser';
import type {
  AutomationBatchResponse,
  AutomationHandle,
  AutomationValue,
} from '@docx-editor.dev/core/automation';
import type {
  EditorRevisionAnchor,
  EditorSubstitution,
} from '@lexon/contracts';

type Bytes = Uint8Array;

interface OoxmlAttributeLike {
  readonly namespaceUri?: string | null;
  readonly localName?: string;
  readonly value: string;
}

interface OoxmlNodeLike {
  readonly kind?: string;
  readonly localName?: string;
  readonly attributes?: readonly OoxmlAttributeLike[];
  readonly children?: readonly OoxmlNodeLike[];
}

interface WorkerJobBase {
  readonly jobId: number;
  readonly bytes: Uint8Array;
}

type WorkerJob =
  | (WorkerJobBase & {
      readonly operation: 'applySuggestions';
      readonly author: string;
      readonly substitutions: readonly EditorSubstitution[];
    })
  | (WorkerJobBase & { readonly operation: 'listChanges' })
  | (WorkerJobBase & {
      readonly operation: 'resolveChanges';
      readonly revisionAnchor: EditorRevisionAnchor;
      readonly action: 'accept' | 'reject';
    })
  | (WorkerJobBase & {
      readonly operation: 'save';
      readonly author?: string;
    })
  | (WorkerJobBase & {
      readonly operation: 'buildFragment';
      readonly revisionAnchor: EditorRevisionAnchor;
      readonly maximumBytes?: number;
    });

function operationValue(
  response: AutomationBatchResponse,
  index: number,
): AutomationValue {
  const result = response.results[index];
  if (!result || result.status !== 'ok')
    throw new Error('editor_operation_failed');
  return result.value;
}

function expectAutomationValue<Kind extends AutomationValue['kind']>(
  value: AutomationValue,
  kind: Kind,
): Extract<AutomationValue, { kind: Kind }> {
  if (value.kind !== kind) throw new Error('editor_operation_failed');
  return value as Extract<AutomationValue, { kind: Kind }>;
}

function automationHandle(response: AutomationBatchResponse, index: number) {
  return expectAutomationValue(operationValue(response, index), 'handle')
    .handle;
}

function automationHandles(response: AutomationBatchResponse, index: number) {
  return expectAutomationValue(operationValue(response, index), 'handles')
    .handles;
}

function automationText(response: AutomationBatchResponse, index: number) {
  return expectAutomationValue(operationValue(response, index), 'text').text;
}

function automationSpan(response: AutomationBatchResponse, index: number) {
  return expectAutomationValue(operationValue(response, index), 'span').span;
}

type RevisionAnchorEntry = EditorRevisionAnchor['revisions'][number];

function revisionKind(value: string): RevisionAnchorEntry['kind'] {
  const normalized = value.toLowerCase();
  if (normalized === 'insert' || normalized === 'delete') return normalized;
  if (
    normalized === 'property' ||
    normalized === 'paragraphproperty' ||
    normalized === 'tableproperty' ||
    normalized === 'sectionproperty' ||
    normalized === 'style' ||
    normalized === 'styledefinition' ||
    normalized === 'paragraphnumber'
  )
    return 'format';
  if (normalized === 'movedfrom') return 'moveFrom';
  if (normalized === 'movedto') return 'moveTo';
  throw new Error('editor_operation_failed');
}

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
  const walk = (node: OoxmlNodeLike, partName: string) => {
    if (!node || node.kind === 'textValue') return;
    const structuralKind =
      node.localName === 'ins'
        ? 'insert'
        : node.localName === 'del'
          ? 'delete'
          : node.localName === 'moveFrom'
            ? 'moveFrom'
            : node.localName === 'moveTo'
              ? 'moveTo'
              : node.localName?.endsWith('PrChange')
                ? 'format'
                : undefined;
    if (structuralKind) {
      const attribute = (name: string) =>
        (node.attributes ?? []).find(
          (candidate) =>
            candidate.namespaceUri ===
              'http://schemas.openxmlformats.org/wordprocessingml/2006/main' &&
            candidate.localName === name,
        )?.value;
      const requiredAttribute = (name: string) => {
        const value = attribute(name);
        if (typeof value !== 'string' || value.length === 0)
          throw new Error('editor_operation_failed');
        return value;
      };
      revisions.push({
        partName,
        kind: structuralKind,
        id: requiredAttribute('id'),
        author: requiredAttribute('author'),
        date: requiredAttribute('date'),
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
  const host = opened.host;
  const read = () => {
    const document = automationHandle(
      host.execute({ operations: [{ op: 'getDocument' }] }),
      0,
    );
    const body = automationHandle(
      host.execute({ operations: [{ op: 'getBody', document }] }),
      0,
    );
    const revisions = automationHandles(
      host.execute({ operations: [{ op: 'getRevisions', body }] }),
      0,
    );
    const reads = host.execute({
      operations: revisions.flatMap((revision) => [
        { op: 'getRevisionType', revision },
        { op: 'getRevisionAuthor', revision },
        { op: 'getRevisionDate', revision },
        { op: 'getRevisionRange', revision },
      ]),
    });
    if (!reads.ok) throw new Error('editor_operation_failed');
    const entries = revisions.map((revision, index) => {
      const base = index * 4;
      const span = automationSpan(reads, base + 3);
      const paragraphIds = host.execute({
        operations: [
          { op: 'getParagraphId', paragraph: span.start.paragraph },
          { op: 'getParagraphId', paragraph: span.end.paragraph },
        ],
      });
      if (!paragraphIds.ok) throw new Error('editor_operation_failed');
      return {
        handle: revision,
        kind: revisionKind(automationText(reads, base)),
        author: automationText(reads, base + 1),
        date: automationText(reads, base + 2),
        startParagraphId: automationText(paragraphIds, 0),
        startOffset: span.start.offset,
        endParagraphId: automationText(paragraphIds, 1),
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
    return state.entries.map((entry, index) => {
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

async function listChanges(
  job: Extract<WorkerJob, { operation: 'listChanges' }>,
) {
  const entries = await structuralEntries(new Uint8Array(job.bytes));
  const byPart = new Map<string, RevisionAnchorEntry[]>();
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

function sameRevision(
  left: EditorRevisionAnchor['revisions'][number] & { partName: string },
  right: EditorRevisionAnchor['revisions'][number] & { partName: string },
) {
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

async function resolveChanges(
  job: Extract<WorkerJob, { operation: 'resolveChanges' }>,
) {
  const bytes = new Uint8Array(job.bytes);
  const { host, read } = await automationState(bytes);
  try {
    const addresses = await readRevisionAddresses(bytes);
    const state = read();
    if (state.entries.length !== addresses.length)
      throw new Error('editor_operation_failed');
    const entries = state.entries.map((entry, index) => ({
      ...entry,
      id: addresses[index]!.id,
      partName: addresses[index]!.partName,
    }));
    const used = new Set<number>();
    const handles: AutomationHandle[] = [];
    for (const wanted of job.revisionAnchor.revisions) {
      const matches = entries
        .map((entry, index) => ({ entry, index }))
        .filter(
          ({ entry, index }) =>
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
    if (!decision.ok) throw new Error('editor_operation_failed');
    const result = expectAutomationValue(
      operationValue(decision, 0),
      'revisionBatch',
    ).result;
    if (!result || result.skipped.length !== 0)
      throw new Error('editor_operation_failed');
    const saved = host.save();
    if (!saved.ok) throw new Error('editor_operation_failed');
    return { bytes: saved.bytes };
  } finally {
    host.dispose?.();
  }
}

async function applySuggestions(
  job: Extract<WorkerJob, { operation: 'applySuggestions' }>,
) {
  const bytes = new Uint8Array(job.bytes);
  const before = await readRevisionAddresses(bytes);
  const beforeKeys = new Set(before.map(revisionKey));
  const { DocxEditor } = await import('@docx-editor.dev/editor-api');
  const runtime = await DocxEditor.createServer(bytes, { author: job.author });
  let saved: Bytes;
  try {
    await runtime.run(async (context) => {
      context.document.changeTrackingMode = 'TrackMineOnly';
      for (const substitution of job.substitutions) {
        const anchorText = `${substitution.contextBefore ?? ''}${substitution.find}${substitution.contextAfter ?? ''}`;
        const anchors = context.document.body.search(anchorText, {
          matchCase: true,
        });
        anchors.load('items');
        await context.sync();
        if (anchors.items.length === 0)
          throw new Error('editor_anchor_not_found');
        if (anchors.items.length > 1)
          throw new Error('editor_anchor_ambiguous');
        const anchor = anchors.items[0];
        if (!anchor) throw new Error('editor_anchor_not_found');
        const matches = anchor.search(substitution.find, { matchCase: true });
        matches.load('items');
        await context.sync();
        if (matches.items.length === 0)
          throw new Error('editor_operation_failed');
        if (matches.items.length > 1)
          throw new Error('editor_anchor_ambiguous');
        const match = matches.items[0];
        if (!match) throw new Error('editor_operation_failed');
        match.insertText(substitution.replace, 'Replace');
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
  const host = opened.host;
  try {
    const document = automationHandle(
      host.execute({ operations: [{ op: 'getDocument' }] }),
      0,
    );
    const body = automationHandle(
      host.execute({ operations: [{ op: 'getBody', document }] }),
      0,
    );
    const handles = automationHandles(
      host.execute({ operations: [{ op: 'getRevisions', body }] }),
      0,
    );
    const reads = host.execute({
      operations: handles.flatMap((revision) => [
        { op: 'getRevisionType', revision },
        { op: 'getRevisionAuthor', revision },
        { op: 'getRevisionDate', revision },
        { op: 'getRevisionRange', revision },
      ]),
    });
    const entries: RevisionAnchorEntry[] = [];
    for (let index = 0; index < after.length; index += 1) {
      const address = after[index]!;
      if (
        !difference.some(
          (candidate) => revisionKey(candidate) === revisionKey(address),
        )
      )
        continue;
      const base = index * 4;
      const span = automationSpan(reads, base + 3);
      const paragraphIds = host.execute({
        operations: [
          { op: 'getParagraphId', paragraph: span.start.paragraph },
          { op: 'getParagraphId', paragraph: span.end.paragraph },
        ],
      });
      entries.push({
        kind: revisionKind(address.kind),
        id: address.id,
        author: address.author,
        date: address.date,
        startParagraphId: automationText(paragraphIds, 0),
        startOffset: span.start.offset,
        endParagraphId: automationText(paragraphIds, 1),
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

// F19 task 8: attributed flat-OPC fragment extraction (spec §4.7/§4.8).
// Pure XML derivation inside the worker seam — the document already carries
// native revisions from applySuggestions; this operation selects the single
// paragraph carrying the anchor revisions, carries the source root's
// namespace declarations so extracted w14:* attributes never become
// undeclared, validates structure before emission, and enforces the byte
// budget. Fragment bytes never persist; they exist only for the response.
const XML_PACKAGE_NS = 'http://schemas.microsoft.com/office/2006/xmlPackage';
const PACKAGE_REL_NS =
  'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE_REL_NS =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const FRAGMENT_DEFAULT_MAXIMUM_BYTES = 65536;

function fragmentFailure(code: string): never {
  throw new Error(code);
}

function validateFragmentWellFormed(ooxml: string): void {
  if (XMLValidator.validate(ooxml) !== true)
    fragmentFailure('editor_fragment_invalid');
  const declared = new Set(
    [...ooxml.matchAll(/xmlns:([A-Za-z0-9]+)="[^"]*"/g)].map(
      (match) => match[1],
    ),
  );
  const used = new Set<string>();
  for (const match of ooxml.matchAll(/<\/?([A-Za-z0-9]+):[A-Za-z]/g))
    used.add(match[1]!);
  for (const match of ooxml.matchAll(/\s([A-Za-z0-9]+):[A-Za-z0-9]+="/g))
    used.add(match[1]!);
  used.delete('xml');
  used.delete('xmlns');
  for (const prefix of used) {
    if (!declared.has(prefix)) fragmentFailure('editor_fragment_invalid');
  }
}

function buildFragment(
  job: WorkerJobBase & {
    readonly operation: 'buildFragment';
    readonly revisionAnchor: EditorRevisionAnchor;
    readonly maximumBytes?: number;
  },
) {
  const maximumBytes = job.maximumBytes ?? FRAGMENT_DEFAULT_MAXIMUM_BYTES;
  const documentXml = strFromU8(
    unzipSync(job.bytes)['word/document.xml'] ?? new Uint8Array(),
  );
  if (!documentXml) fragmentFailure('editor_fragment_context_missing');
  const anchorIds = new Set(
    job.revisionAnchor.revisions.map((revision) => revision.id),
  );
  const paragraphs =
    documentXml.match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g) ?? [];
  const hits = paragraphs.filter((paragraph) => {
    if (!paragraph.includes('<w:ins') && !paragraph.includes('<w:del'))
      return false;
    for (const id of anchorIds) {
      if (paragraph.includes(`w:id="${id}"`)) return true;
    }
    return false;
  });
  if (hits.length === 0) fragmentFailure('editor_fragment_context_missing');
  if (hits.length > 1) fragmentFailure('editor_fragment_context_ambiguous');
  const fragmentBody = hits[0]!;
  if (fragmentBody.includes('TargetMode="External"'))
    fragmentFailure('editor_fragment_invalid');
  const sourceOpenTag =
    documentXml.match(/<w:document(?:\s[^>]*)?>/)?.[0] ?? '';
  const namespaceDeclarations = [
    ...sourceOpenTag.matchAll(/xmlns(?::[A-Za-z0-9]+)?="[^"]*"/g),
  ].map((match) => match[0]);
  if (
    !namespaceDeclarations.some((declaration) =>
      declaration.startsWith('xmlns:w='),
    )
  )
    fragmentFailure('editor_fragment_invalid');
  const revisionCount =
    (fragmentBody.match(/<w:ins[\s>]/g) ?? []).length +
    (fragmentBody.match(/<w:del[\s>]/g) ?? []).length;
  const ooxml = `<pkg:package xmlns:pkg="${XML_PACKAGE_NS}"><pkg:part pkg:name="/_rels/.rels" pkg:contentType="application/vnd.openxmlformats-package.relationships+xml"><pkg:xmlData><Relationships xmlns="${PACKAGE_REL_NS}"><Relationship Id="rId1" Type="${OFFICE_REL_NS}/officeDocument" Target="word/document.xml"/></Relationships></pkg:xmlData></pkg:part><pkg:part pkg:name="/word/document.xml" pkg:contentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"><pkg:xmlData><w:document ${namespaceDeclarations.join(' ')}><w:body>${fragmentBody}<w:sectPr/></w:body></w:document></pkg:xmlData></pkg:part></pkg:package>`;
  const bytes = Buffer.byteLength(ooxml, 'utf8');
  if (bytes > maximumBytes) fragmentFailure('editor_fragment_oversized');
  validateFragmentWellFormed(ooxml);
  return {
    ooxml,
    bytes,
    sha256: createHash('sha256').update(ooxml, 'utf8').digest('hex'),
    revisionCount,
  };
}

async function execute(job: WorkerJob): Promise<unknown> {
  if (job.operation === 'buildFragment') return buildFragment(job);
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

parentPort?.on('message', (message) => {
  const job = message as WorkerJob;
  void execute(job)
    .then((result) => {
      const transfer: ArrayBuffer[] = [];
      if (
        typeof result === 'object' &&
        result !== null &&
        'bytes' in result &&
        result.bytes instanceof Uint8Array
      )
        transfer.push(result.bytes.buffer as ArrayBuffer);
      parentPort?.postMessage({ jobId: job.jobId, ok: true, result }, transfer);
    })
    .catch((error) => {
      const code =
        error instanceof Error &&
        [
          'editor_anchor_not_found',
          'editor_anchor_ambiguous',
          'editor_fragment_context_missing',
          'editor_fragment_context_ambiguous',
          'editor_fragment_invalid',
          'editor_fragment_oversized',
        ].includes(error.message)
          ? error.message
          : 'editor_operation_failed';
      parentPort?.postMessage({ jobId: job.jobId, ok: false, code });
    });
});
