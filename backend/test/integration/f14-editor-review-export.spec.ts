import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { strFromU8, unzipSync } from 'fflate';
import { EigenpalEditorPort } from '../../src/modules/editor/editor-port.js';
import { makeEditorFixtureDocx } from '../helpers/f14-docx-fixture.js';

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
