import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const root = process.cwd();
const outDir = path.join(root, 'docs/references/F13-s4-spike');
const port = 4197;
const vite = spawn(
  'pnpm',
  [
    'exec',
    'vite',
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--strictPort',
  ],
  {
    cwd: path.join(root, 'frontend/test/f13-s4-spike/grid'),
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);
let browser;
try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('vite startup timeout')),
      15000,
    );
    vite.stdout.on('data', (chunk) => {
      if (String(chunk).includes('Local:')) {
        clearTimeout(timer);
        resolve();
      }
    });
    vite.stderr.on('data', (chunk) => process.stderr.write(chunk));
    vite.on('exit', (code) => reject(new Error(`vite exited ${code}`)));
  });
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({
    viewport: { width: 1100, height: 720 },
  });
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__f13SpikeReady === true);
  const metrics = await page.evaluate(() => window.__f13Measure(5000));
  const versions = await page.evaluate(async () => ({
    userAgent: navigator.userAgent,
  }));
  const result = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    packages: {
      '@tanstack/react-table': JSON.parse(
        fs.readFileSync(
          path.join(
            root,
            'frontend/node_modules/@tanstack/react-table/package.json',
          ),
          'utf8',
        ),
      ).version,
      '@tanstack/react-virtual': JSON.parse(
        fs.readFileSync(
          path.join(
            root,
            'frontend/node_modules/@tanstack/react-virtual/package.json',
          ),
          'utf8',
        ),
      ).version,
      react: JSON.parse(
        fs.readFileSync(
          path.join(root, 'frontend/node_modules/react/package.json'),
          'utf8',
        ),
      ).version,
    },
    browser: versions.userAgent,
    scenario:
      '50 rows x 20 generated columns; deterministic placeholder cell identifiers; 20 cell-state mutations every 40 ms for 5 s while scrolling diagonally out and back',
    metrics,
    thresholds: {
      renderedCellsLessThan: 300,
      p95FrameMsAtMost: 40,
      longTaskCountAtMost: 2,
    },
    pass:
      metrics.renderedCells < 300 &&
      metrics.p95FrameMs <= 40 &&
      metrics.longTasks.count <= 2,
  };
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, 'grid-metrics.json'),
    `${JSON.stringify(result, null, 2)}\n`,
  );
  console.log(
    JSON.stringify({ pass: result.pass, metrics: result.metrics }, null, 2),
  );
  if (!result.pass) process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  vite.kill('SIGTERM');
}
