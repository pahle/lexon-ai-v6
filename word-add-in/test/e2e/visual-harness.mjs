import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';

const root = resolve(new URL('../../..', import.meta.url).pathname);
const dist = join(root, 'word-add-in/dist');
const out = join(root, 'word-add-in/test/e2e/captures');
const types = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.png', 'image/png'],
  ['.woff2', 'font/woff2'],
  ['.json', 'application/json; charset=utf-8'],
  ['.xml', 'application/xml; charset=utf-8'],
]);
const states = [
  'signed-out',
  'signing-in',
  'sign-in-error',
  'chat-selection',
  'approval-card',
  'applied-confirmation',
  'applied-fallback',
  'history',
  'org-switcher',
  'version-upgrade',
];
const widths = [320, 360, 480];
const themes = ['light', 'dark'];

function serve() {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname === '/' ? '/taskpane.html' : url.pathname;
    if (path === '/runtime-config.json') {
      res.writeHead(200, {
        'content-type': types.get('.json'),
        'cache-control': 'no-store',
      });
      res.end(JSON.stringify({ webOrigin: 'https://app.lexon.test' }));
      return;
    }
    try {
      let body = await readFile(join(dist, decodeURIComponent(path)));
      if (path === '/taskpane.html') {
        body = Buffer.from(
          body
            .toString('utf8')
            .replace(
              /<script[^>]+appsforoffice\.microsoft\.com[^>]*><\/script>/,
              '',
            ),
        );
      }
      res.writeHead(200, {
        'content-type': types.get(extname(path)) ?? 'application/octet-stream',
      });
      res.end(body);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  return new Promise((resolveServer) => {
    server.listen(0, '127.0.0.1', () =>
      resolveServer({ server, port: server.address().port }),
    );
  });
}

const officeMockSource = (state) => `
  window.__LEXON_ADDIN_TEST_HOOK__ = { model: { state: ${JSON.stringify(state)} } };
  window.Office = {
    AsyncResultStatus: { Succeeded: 'succeeded' },
    EventType: { DialogMessageReceived: 'message', DialogEventReceived: 'event' },
    context: { requirements: { isSetSupported: () => true }, ui: { displayDialogAsync: () => undefined } },
    onReady: () => Promise.resolve(),
  };
`;

const { server, port } = await serve();
const browser = await chromium.launch({ headless: true });
const failures = [];
await mkdir(out, { recursive: true });
try {
  for (const state of states) {
    for (const width of widths) {
      for (const theme of themes) {
        const context = await browser.newContext({
          viewport: { width, height: 700 },
          colorScheme: theme,
        });
        await context.route('https://appsforoffice.microsoft.com/**', (route) =>
          route.fulfill({
            contentType: 'text/javascript',
            body: 'window.Office={AsyncResultStatus:{Succeeded:"succeeded"},EventType:{DialogMessageReceived:"message",DialogEventReceived:"event"},context:{requirements:{isSetSupported:function(){return true}},ui:{displayDialogAsync:function(){}}},onReady:function(){return Promise.resolve()}};',
          }),
        );
        const page = await context.newPage();
        await page.addInitScript(officeMockSource(state));
        await page.goto(`http://127.0.0.1:${port}/taskpane.html`, {
          waitUntil: 'networkidle',
        });
        await page.waitForSelector(`[data-state="${state}"]`, {
          state: 'attached',
          timeout: 5000,
        });
        await page.evaluate(() => document.fonts.ready);
        // Theme-emulation guard: prefers-color-scheme must actually drive the
        // production tokens, otherwise a capture pair is silently identical.
        const bg = await page.evaluate(() =>
          getComputedStyle(document.documentElement)
            .getPropertyValue('--bg')
            .trim(),
        );
        const expectedBg = theme === 'dark' ? '#121011' : '#ffffff';
        if (bg !== expectedBg)
          failures.push(
            `${state}/${width}/${theme}: theme tokens not applied (--bg ${bg}, expected ${expectedBg})`,
          );
        const axe = await new AxeBuilder({ page }).analyze();
        if (axe.violations.length > 0) {
          failures.push(
            `${state}/${width}/${theme}: ${axe.violations.map((v) => v.id).join(', ')}`,
          );
        }
        await page.screenshot({
          path: join(out, `${state}-${width}-${theme}.png`),
        });
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
  server.close();
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log(
  `captured ${states.length * widths.length * themes.length} production task-pane images in ${out}`,
);
