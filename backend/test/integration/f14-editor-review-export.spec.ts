import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { strFromU8, unzipSync } from 'fflate';
import { EigenpalEditorPort } from '../../src/modules/editor/editor-port.js';
import {
  makeEditorFixtureDocx,
  makeEditorFormatRevisionFixtureDocx,
  makeEditorMoveRevisionFixtureDocx,
} from '../helpers/f14-docx-fixture.js';

const author = 'Lexon AI (on behalf of Integration User)';

async function trackedFixture(port: EigenpalEditorPort) {
  return port.applySuggestions({
    bytes: makeEditorFixtureDocx(),
    author,
    substitutions: [
      {
        find: 'within 7 days',
        replace: 'within 30 days',
        reason: 'Align the payment deadline.',
      },
    ],
  });
}

test('EditorPort lists a formatting revision with a stable structural anchor', async () => {
  const port = new EigenpalEditorPort({
    size: 1,
    queueLimit: 2,
    timeoutMs: 10000,
  });
  try {
    const listed = await port.listChanges({
      bytes: makeEditorFormatRevisionFixtureDocx(),
    });
    expect(listed).toHaveLength(1);
    expect(listed[0]!.revisionAnchor.revisions).toHaveLength(1);
    expect(listed[0]!.revisionAnchor.revisions[0]).toMatchObject({
      kind: 'format',
      id: '41',
      author: 'Integration User',
    });

    const documentXml = (bytes: Uint8Array) =>
      strFromU8(unzipSync(bytes)['word/document.xml']!);
    const accepted = await port.resolveChanges({
      bytes: makeEditorFormatRevisionFixtureDocx(),
      revisionAnchor: listed[0]!.revisionAnchor,
      action: 'accept',
    });
    expect(documentXml(accepted.bytes)).toContain('<w:b/>');
    expect(documentXml(accepted.bytes)).not.toContain('rPrChange');
    const rejected = await port.resolveChanges({
      bytes: makeEditorFormatRevisionFixtureDocx(),
      revisionAnchor: listed[0]!.revisionAnchor,
      action: 'reject',
    });
    expect(documentXml(rejected.bytes)).not.toContain('<w:b/>');
    expect(documentXml(rejected.bytes)).not.toContain('rPrChange');
  } finally {
    await port.close();
  }
});

test('EditorPort lists move revisions with their native kinds and ids', async () => {
  const port = new EigenpalEditorPort({
    size: 1,
    queueLimit: 2,
    timeoutMs: 10000,
  });
  try {
    const listed = await port.listChanges({
      bytes: makeEditorMoveRevisionFixtureDocx(),
    });
    expect(listed).toHaveLength(1);
    expect(
      listed[0]!.revisionAnchor.revisions.map((revision) => [
        revision.kind,
        revision.id,
      ]),
    ).toEqual([
      ['moveFrom', '42'],
      ['moveTo', '43'],
    ]);

    const documentXml = (bytes: Uint8Array) =>
      strFromU8(unzipSync(bytes)['word/document.xml']!);
    const accepted = await port.resolveChanges({
      bytes: makeEditorMoveRevisionFixtureDocx(),
      revisionAnchor: listed[0]!.revisionAnchor,
      action: 'accept',
    });
    expect(documentXml(accepted.bytes)).not.toContain('<w:moveFrom ');
    expect(documentXml(accepted.bytes)).not.toContain('<w:moveFromRangeStart');
    expect(documentXml(accepted.bytes)).not.toContain('<w:moveTo ');
    expect(documentXml(accepted.bytes)).not.toContain('<w:moveToRangeStart');
    const rejected = await port.resolveChanges({
      bytes: makeEditorMoveRevisionFixtureDocx(),
      revisionAnchor: listed[0]!.revisionAnchor,
      action: 'reject',
    });
    expect(documentXml(rejected.bytes)).not.toContain('<w:moveFrom ');
    expect(documentXml(rejected.bytes)).not.toContain('<w:moveFromRangeStart');
    expect(documentXml(rejected.bytes)).not.toContain('<w:moveTo ');
    expect(documentXml(rejected.bytes)).not.toContain('<w:moveToRangeStart');
  } finally {
    await port.close();
  }
});

test('EditorPort lists structural revisions and resolves exact anchors atomically', async () => {
  const port = new EigenpalEditorPort({
    size: 1,
    queueLimit: 2,
    timeoutMs: 10000,
  });
  try {
    const edited = await trackedFixture(port);
    const listed = await port.listChanges({ bytes: edited.bytes });
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ status: 'pending' });
    expect(listed[0]!.revisionAnchor).toEqual(edited.revisionAnchor);
    const reloaded = await port.save({ bytes: edited.bytes });
    const relisted = await port.listChanges({ bytes: reloaded.bytes });
    expect(relisted).toHaveLength(1);
    expect(relisted[0]!.revisionAnchor).toEqual(edited.revisionAnchor);
    expect(listed[0]!.revisionAnchor.revisions).toHaveLength(2);
    for (const revision of listed[0]!.revisionAnchor.revisions) {
      expect(revision.startParagraphId).toMatch(/^[A-Fa-f0-9]{8}$/u);
      expect(revision.endParagraphId).toMatch(/^[A-Fa-f0-9]{8}$/u);
    }

    const accepted = await port.resolveChanges({
      bytes: edited.bytes,
      revisionAnchor: edited.revisionAnchor,
      action: 'accept',
    });
    const acceptedXml = strFromU8(
      unzipSync(accepted.bytes)['word/document.xml']!,
    );
    expect(acceptedXml).not.toMatch(/<w:(ins|del)[\s>]/u);
    expect(acceptedXml).toContain('within 30 days');

    const rejected = await port.resolveChanges({
      bytes: edited.bytes,
      revisionAnchor: edited.revisionAnchor,
      action: 'reject',
    });
    const rejectedXml = strFromU8(
      unzipSync(rejected.bytes)['word/document.xml']!,
    );
    expect(rejectedXml).not.toMatch(/<w:(ins|del)[\s>]/u);
    expect(rejectedXml).toContain('within 7 days');
    expect(rejectedXml).not.toContain('within 30 days');

    const stale = {
      ...edited.revisionAnchor,
      revisions: edited.revisionAnchor.revisions.map((revision) => ({
        ...revision,
        startOffset: revision.startOffset + 1,
      })),
    };
    await expect(
      port.resolveChanges({
        bytes: edited.bytes,
        revisionAnchor: stale,
        action: 'accept',
      }),
    ).rejects.toMatchObject({ code: 'editor_anchor_not_found' });
  } finally {
    await port.close();
  }
});
