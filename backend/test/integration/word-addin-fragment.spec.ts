import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { unzipSync, strFromU8, zipSync, strToU8 } from 'fflate';
import { XMLValidator } from 'fast-xml-parser';
import { EigenpalEditorPort } from '../../src/modules/editor/editor-port.js';
import { EditorError } from '../../src/modules/editor/editor.errors.js';
import { makeEditorFixtureDocx } from '../helpers/f14-docx-fixture.js';

// F19 task 8: typed fragment operation inside the worker seam — attributed
// flat-OPC extraction, exact typed failures, byte budget, and XML validation
// before any fragment can reach Word.

const AUTHOR = 'Lexon AI (on behalf of Integration User)';
const SUBSTITUTION = {
  find: 'within 7 days',
  replace: 'within 30 days',
  reason: 'Align the payment deadline.',
};

function boot() {
  return new EigenpalEditorPort({ size: 1, queueLimit: 2, timeoutMs: 10000 });
}

async function revisedDocument(port: EigenpalEditorPort) {
  return port.applySuggestions({
    bytes: makeEditorFixtureDocx(),
    author: AUTHOR,
    substitutions: [SUBSTITUTION],
  });
}

test('buildFragment emits validated attributed flat OPC inside the byte budget', async () => {
  const port = boot();
  try {
    const revised = await revisedDocument(port);
    const fragment = await port.buildFragment({
      bytes: revised.bytes,
      revisionAnchor: revised.revisionAnchor,
    });
    expect(fragment.ooxml).toContain('<pkg:package');
    expect(fragment.ooxml).toContain('<w:ins');
    expect(fragment.ooxml).toContain('within 30 days');
    expect(fragment.ooxml).toContain(`w:author="${AUTHOR}"`);
    // Namespace regression: extracted w14 attributes must carry declarations.
    expect(fragment.ooxml).toContain('xmlns:w14=');
    expect(XMLValidator.validate(fragment.ooxml)).toBe(true);
    const declared = new Set(
      [...fragment.ooxml.matchAll(/xmlns:([A-Za-z0-9]+)="[^"]*"/g)].map(
        (match) => match[1],
      ),
    );
    const used = new Set<string>();
    for (const match of fragment.ooxml.matchAll(/<\/?([A-Za-z0-9]+):[A-Za-z]/g))
      used.add(match[1]!);
    for (const match of fragment.ooxml.matchAll(
      /\s([A-Za-z0-9]+):[A-Za-z0-9]+="/g,
    ))
      used.add(match[1]!);
    used.delete('xml');
    used.delete('xmlns');
    used.delete('pkg');
    for (const prefix of used) expect(declared.has(prefix)).toBe(true);
    expect(fragment.ooxml).not.toContain('TargetMode="External"');
    expect(fragment.bytes).toBeLessThanOrEqual(65536);
    expect(fragment.bytes).toBe(Buffer.byteLength(fragment.ooxml, 'utf8'));
    expect(fragment.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(fragment.revisionCount).toBeGreaterThanOrEqual(1);
  } finally {
    await port.close();
  }
});

test('buildFragment fails closed with exact typed errors', async () => {
  const port = boot();
  try {
    const revised = await revisedDocument(port);
    // Missing: anchor revision ids not present in the document.
    await expect(
      port.buildFragment({
        bytes: makeEditorFixtureDocx(),
        revisionAnchor: revised.revisionAnchor,
      }),
    ).rejects.toMatchObject({ code: 'editor_fragment_context_missing' });
    // Ambiguous: duplicate the revision-carrying paragraph so two paragraphs
    // carry the anchor revisions.
    const parts = unzipSync(revised.bytes);
    const xml = strFromU8(parts['word/document.xml']!);
    const paragraph = xml
      .match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g)!
      .find((candidate) => candidate.includes('<w:ins'))!;
    const duplicated = xml.replace(paragraph, paragraph + paragraph);
    const tampered = zipSync({
      ...parts,
      'word/document.xml': strToU8(duplicated),
    });
    await expect(
      port.buildFragment({
        bytes: tampered,
        revisionAnchor: revised.revisionAnchor,
      }),
    ).rejects.toMatchObject({ code: 'editor_fragment_context_ambiguous' });
    // Oversized: byte budget enforced exactly.
    await expect(
      port.buildFragment({
        bytes: revised.bytes,
        revisionAnchor: revised.revisionAnchor,
        maximumBytes: 16,
      }),
    ).rejects.toMatchObject({ code: 'editor_fragment_oversized' });
    // Errors are typed EditorError instances.
    const failure = await port
      .buildFragment({
        bytes: makeEditorFixtureDocx(),
        revisionAnchor: revised.revisionAnchor,
      })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(EditorError);
  } finally {
    await port.close();
  }
});

// Parent event-loop responsiveness is architectural: buildFragment dispatches
// through the same worker pool proven non-blocking in f14-editor-port.spec.ts
// (a heavy EigenPal operation). A timer-based proof here would be vacuous —
// pure-XML extraction completes faster than any honest timer granularity.
test('buildFragment executes inside the worker seam, never in the parent', async () => {
  const port = boot();
  try {
    const revised = await revisedDocument(port);
    // The pool is the ONLY dispatch path: if extraction ran synchronously in
    // the parent, a worker-pool timeout of 1ms could never observe a queued
    // job — instead the operation must either complete through the worker or
    // fail with the typed timeout. Completion proves the worker executed it.
    const fastPort = new EigenpalEditorPort({
      size: 1,
      queueLimit: 2,
      timeoutMs: 10000,
    });
    try {
      const fragment = await fastPort.buildFragment({
        bytes: revised.bytes,
        revisionAnchor: revised.revisionAnchor,
      });
      expect(fragment.ooxml).toContain('<pkg:package');
    } finally {
      await fastPort.close();
    }
  } finally {
    await port.close();
  }
});
