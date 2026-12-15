import React from 'react';
import { createRoot } from 'react-dom/client';
import { DocxEditor } from '@docx-editor.dev/react';
import { reviewModule, useReview } from '@docx-editor.dev/pro/react';
import { fixtureBase64 } from './fixture-bytes.js';

const bytes = Uint8Array.from(atob(fixtureBase64), (char) =>
  char.charCodeAt(0),
);
window.__f14Status = 'mounting';
window.__f14Error = null;

function reviewSummary(item) {
  return {
    key: item.key,
    id: item.id,
    kind: item.kind,
    revisionKind: item.revisionKind ?? null,
    resolved: item.kind === 'comment' ? item.resolved : null,
    replyCount: item.replyIds?.length ?? 0,
    isThreadChild: Boolean(item.parentId || item.parentRevisionId),
    author: item.author,
    date: item.date ?? null,
    readOnly: item.readOnly,
  };
}

function ReviewProbe() {
  const review = useReview({ pairReplacements: false });
  React.useEffect(() => {
    window.__f14ReviewApi = {
      state: () => ({
        ready: review.ready,
        items: review.items.map(reviewSummary),
      }),
      acceptKey: (key) => {
        const item = review.items.find((candidate) => candidate.key === key);
        return item ? review.accept(item) : null;
      },
      rejectKey: (key) => {
        const item = review.items.find((candidate) => candidate.key === key);
        return item ? review.reject(item) : null;
      },
      commentOnMatch: (query, text) => {
        const [match] = window.__f14Editor.findMatches(query, {
          matchCase: true,
        });
        if (!match) return 'not-found';
        const selected = window.__f14Editor.selectMatch(match);
        if (!selected.ok) return `select-${selected.code}`;
        return review.comment(text);
      },
      replyKey: (key, text) => {
        const item = review.items.find((candidate) => candidate.key === key);
        return item ? review.reply(item, text) : null;
      },
      resolveKey: (key) => {
        const item = review.items.find((candidate) => candidate.key === key);
        return item ? review.resolve(item) : null;
      },
      reopenKey: (key) => {
        const item = review.items.find((candidate) => candidate.key === key);
        return item ? review.reopen(item) : null;
      },
      removeKey: (key) => {
        const item = review.items.find((candidate) => candidate.key === key);
        return item ? review.remove(item) : null;
      },
    };
  });
  return null;
}

function SpikeEditor() {
  return React.createElement(
    DocxEditor.Root,
    {
      document: bytes,
      mode: 'edit',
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
    },
    React.createElement(ReviewProbe),
    React.createElement(
      DocxEditor.Viewport,
      null,
      React.createElement(DocxEditor.Content),
    ),
  );
}

try {
  createRoot(document.getElementById('root')).render(
    React.createElement(SpikeEditor),
  );
} catch (error) {
  window.__f14Status = 'error';
  window.__f14Error = error instanceof Error ? error.message : String(error);
}
