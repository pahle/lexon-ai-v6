import { DocxEditor } from '@docx-editor.dev/editor-api';
import { makeFeatureDocx } from './fixture.mjs';

const author = 'Lexon AI (on behalf of Spike User)';
const runtime = await DocxEditor.createServer(makeFeatureDocx(), { author });
try {
  await runtime.run(async (context) => {
    const matches = context.document.body.search('within 7 days', {
      matchCase: true,
    });
    matches.load('items');
    await context.sync();
    context.document.changeTrackingMode = 'TrackMineOnly';
    matches.items[0].insertText('within 30 days', 'Replace');
    await context.sync();
  });
  const saved = await runtime.save();
  process.stdout.write(Buffer.from(saved).toString('base64'));
} finally {
  runtime.dispose();
}
