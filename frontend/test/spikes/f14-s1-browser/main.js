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
      window.__f14Status = 'ready';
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
