import { parentPort, workerData } from 'node:worker_threads';
import { DocxEditor } from '@docx-editor.dev/editor-api';

const runtime = await DocxEditor.createServer(workerData.bytes, {
  author: workerData.author,
});
try {
  await runtime.run(async (context) => {
    const matches = context.document.body.search('within 7 days', {
      matchCase: true,
    });
    matches.load('items');
    await context.sync();
    context.document.changeTrackingMode = 'TrackMineOnly';
    if (matches.items.length === 1)
      matches.items[0].insertText('within 30 days', 'Replace');
    await context.sync();
  });
  const saved = await runtime.save();
  parentPort.postMessage({ ok: true, saved }, [saved.buffer]);
} catch (error) {
  parentPort.postMessage({
    ok: false,
    error: error instanceof Error ? error.message : String(error),
  });
} finally {
  runtime.dispose();
}
