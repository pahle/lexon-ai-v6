import React from 'react';
import { createRoot } from 'react-dom/client';
import { DocxEditor } from '@docx-editor.dev/react';
import { reviewModule } from '@docx-editor.dev/pro/react';
import { fixtureBase64 } from './fixture-bytes.js';

const bytes = Uint8Array.from(atob(fixtureBase64), (char) =>
  char.charCodeAt(0),
);
window.__f14Status = 'mounting';
window.__f14Error = null;

function SpikeEditor() {
  return React.createElement(DocxEditor, {
    document: bytes,
    mode: 'view',
    chrome: false,
    author: 'Lexon AI (on behalf of Spike User)',
    modules: [reviewModule()],
    onReady(editor) {
      window.__f14Editor = editor;
      void (async () => {
        const reviewItems = () =>
          editor
            .getReviewItems({ pairReplacements: false })
            .filter((item) => item.kind === 'revision')
            .map((item) => ({
              key: item.key,
              id: item.id,
              kind: item.kind,
              revisionKind: item.revisionKind,
              author: item.author,
              date: item.date ?? null,
              address: item.item.address,
              ranges: item.item.ranges.map((range) => ({
                partName: range.partName,
                startParagraphId: range.start.paragraphId,
                startOffset: range.start.offset,
                endParagraphId: range.end.paragraphId,
                endOffset: range.end.offset,
              })),
            }));
        const beforeReload = reviewItems();
        const saved = await editor.save();
        editor.load(saved);
        await editor.save();
        const afterReload = reviewItems();
        window.__f14TrackedChanges = { beforeReload, afterReload };
        window.__f14Status = 'ready';
      })().catch((error) => {
        window.__f14Status = 'error';
        window.__f14Error =
          error instanceof Error ? error.message : String(error);
      });
    },
  });
}

try {
  createRoot(document.getElementById('root')).render(
    React.createElement(SpikeEditor),
  );
} catch (error) {
  window.__f14Status = 'error';
  window.__f14Error = error instanceof Error ? error.message : String(error);
}
