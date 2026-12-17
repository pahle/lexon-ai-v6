import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { unzipSync, strFromU8 } from 'fflate';
import { EigenpalEditorPort } from '../../src/modules/editor/editor-port.js';
import { makeEditorFixtureDocx } from '../helpers/f14-docx-fixture.js';

test('EditorPort applies an attributed tracked replacement inside the worker seam', async () => {
  const port = new EigenpalEditorPort({
    size: 1,
    queueLimit: 2,
    timeoutMs: 10000,
  });
  try {
    const result = await port.applySuggestions({
      bytes: makeEditorFixtureDocx(),
      author: 'Lexon AI (on behalf of Integration User)',
      substitutions: [
        {
          find: 'within 7 days',
          replace: 'within 30 days',
          reason: 'Align the payment deadline.',
        },
      ],
    });
    expect(result.bytes.length).toBeGreaterThan(100);
    expect(result.revisionAnchor.v).toBe(1);
    expect(result.revisionAnchor.revisions.length).toBeGreaterThanOrEqual(2);
    const xml = strFromU8(unzipSync(result.bytes)['word/document.xml']!);
    expect(xml).toContain('<w:ins');
    expect(xml).toContain('<w:del');
    expect(xml).toContain('within 30 days');
  } finally {
    await port.close();
  }
});

test('EditorPort keeps the parent event loop responsive during OOXML mutation', async () => {
  const port = new EigenpalEditorPort({
    size: 1,
    queueLimit: 2,
    timeoutMs: 10000,
  });
  try {
    let parentTimerRan = false;
    const timer = setTimeout(() => {
      parentTimerRan = true;
    }, 25);
    await port.applySuggestions({
      bytes: makeEditorFixtureDocx(),
      author: 'Lexon AI (on behalf of Integration User)',
      substitutions: [
        {
          find: 'within 7 days',
          replace: 'within 30 days',
          reason: 'Align the payment deadline.',
        },
      ],
    });
    clearTimeout(timer);
    expect(parentTimerRan).toBe(true);
  } finally {
    await port.close();
  }
});

test('EditorPort distinguishes missing and ambiguous substitution anchors', async () => {
  const port = new EigenpalEditorPort({
    size: 1,
    queueLimit: 2,
    timeoutMs: 10000,
  });
  try {
    await expect(
      port.applySuggestions({
        bytes: makeEditorFixtureDocx(),
        author: 'Lexon AI (on behalf of Integration User)',
        substitutions: [
          {
            find: 'within 90 days',
            replace: 'within 30 days',
            reason: 'Missing anchors fail closed.',
          },
        ],
      }),
    ).rejects.toMatchObject({ code: 'editor_anchor_not_found' });
    await expect(
      port.applySuggestions({
        bytes: makeEditorFixtureDocx(),
        author: 'Lexon AI (on behalf of Integration User)',
        substitutions: [
          {
            find: 'i',
            replace: 'their',
            reason: 'Ambiguous anchors fail closed.',
          },
        ],
      }),
    ).rejects.toMatchObject({ code: 'editor_anchor_ambiguous' });
  } finally {
    await port.close();
  }
});

test('EditorPort enforces exact adjacent substitution context', async () => {
  const port = new EigenpalEditorPort({
    size: 1,
    queueLimit: 2,
    timeoutMs: 10000,
  });
  try {
    await expect(
      port.applySuggestions({
        bytes: makeEditorFixtureDocx(),
        author: 'Lexon AI (on behalf of Integration User)',
        substitutions: [
          {
            find: 'within 7 days',
            replace: 'within 30 days',
            contextBefore: 'Invoice is due ',
            contextAfter: '.',
            reason: 'Mismatched context must fail closed.',
          },
        ],
      }),
    ).rejects.toMatchObject({ code: 'editor_anchor_not_found' });

    const duplicated = makeEditorFixtureDocx(
      'Payment is due within 7 days. The invoice is due within 7 days.',
    );
    const disambiguated = await port.applySuggestions({
      bytes: duplicated,
      author: 'Lexon AI (on behalf of Integration User)',
      substitutions: [
        {
          find: 'within 7 days',
          replace: 'within 30 days',
          contextBefore: 'The invoice is due ',
          contextAfter: '.',
          reason: 'Exact context selects the intended duplicate.',
        },
      ],
    });
    const xml = strFromU8(unzipSync(disambiguated.bytes)['word/document.xml']!);
    expect(xml).toContain('within 30 days');
    expect(xml).toContain('within 7 days');
    expect(xml.indexOf('within 30 days')).toBeGreaterThan(
      xml.indexOf('The invoice'),
    );
  } finally {
    await port.close();
  }
});
