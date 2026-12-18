import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { EigenpalEditorPort } from '../../src/modules/editor/editor-port.js';
import { makeEditorFixtureDocx } from '../helpers/f14-docx-fixture.js';
import { buildAttributedOoxmlFragment } from '../spikes/f19-s1/ooxml-fragment.mjs';

test('F19 S1: EditorPort output becomes a bounded attributed flat-OPC OOXML fragment', async () => {
  const author = 'Lexon AI (on behalf of Spike User)';
  const port = new EigenpalEditorPort({
    size: 1,
    queueLimit: 2,
    timeoutMs: 10000,
  });
  try {
    const started = performance.now();
    const result = await port.applySuggestions({
      bytes: makeEditorFixtureDocx(),
      author,
      substitutions: [
        {
          find: 'within 7 days',
          replace: 'within 30 days',
          reason: 'Extend the payment deadline.',
        },
      ],
    });
    const fragment = buildAttributedOoxmlFragment({
      bytes: result.bytes,
      author,
      maximumBytes: 65536,
    });
    const durationMs = performance.now() - started;
    expect(fragment.bytes).toBeLessThanOrEqual(65536);
    expect(fragment.revisionCount).toBeGreaterThanOrEqual(2);
    expect(durationMs).toBeLessThan(5000);
    expect(fragment.ooxml).toContain('<pkg:package');
    expect(fragment.ooxml).toContain('pkg:name="/word/document.xml"');
    expect(fragment.ooxml).toContain('<w:ins');
    expect(fragment.ooxml).toContain('<w:del');
    expect(fragment.ooxml).toContain(author);
    expect(fragment.ooxml).not.toContain('TargetMode="External"');
    expect(fragment.ooxml).not.toContain('within 7 days.</w:t></w:r></w:p>');
  } finally {
    await port.close();
  }
});
