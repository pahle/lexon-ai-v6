import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { dirname, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import {
  approvedReviewSha256,
  invalidateRecapturedApproval,
  pixelLockedViews,
  visualSetDirectory,
} from '../visual-mode.mjs';

const root = resolve(import.meta.dirname, '../..');
const setIndex = process.argv.indexOf('--set');
const visualSet = setIndex >= 0 ? process.argv[setIndex + 1] : undefined;
const visualRoot = visualSetDirectory(visualSet, root);
const index = JSON.parse(
  await readFile(resolve(visualRoot, 'index.json'), 'utf8'),
);
const approval = JSON.parse(
  await readFile(resolve(visualRoot, 'approval.json'), 'utf8'),
);
assert.equal(approval.version, 1, 'visual approval record version');
assert.ok(
  ['awaiting-owner', 'approved'].includes(approval.status),
  'visual approval status is recognized',
);
// svg-snapshot views are not pixel goldens: no hash, no approval, no byte
// comparison between captures. Planned views are outside the capture domain:
// they are drawn in the prototype but not built yet, the capture helper
// refuses them by design, and an unbuilt future state must never block a
// capture run — the freshness question covers exactly the views this run is
// expected to capture. The slice that builds a planned view moves it to
// pending, which returns it to this domain.
const planned = new Set(index.planned ?? []);
const reviewViews = Object.entries(pixelLockedViews(index)).filter(
  ([id, view]) => view.path.startsWith('review/') && !planned.has(id),
);
assert.ok(reviewViews.length > 0, 'the visual index lists review views');

const freshnessIndex = process.argv.indexOf('--not-before');
let notBefore;
if (freshnessIndex >= 0) {
  const value = process.argv[freshnessIndex + 1];
  if (
    typeof value !== 'string' ||
    !/^[1-9]\d*$/.test(value) ||
    !Number.isSafeInteger(Number(value))
  )
    throw new Error(
      '--not-before must be a valid epoch millisecond timestamp.',
    );
  notBefore = Number(value);
  const imageMtimes = await Promise.all(
    reviewViews.map(async ([, view]) => {
      try {
        return (await stat(resolve(visualRoot, view.path))).mtimeMs;
      } catch {
        return undefined;
      }
    }),
  );
  if (imageMtimes.some((mtime) => mtime === undefined || mtime < notBefore))
    throw new Error('Visual capture must be newer than --not-before.');
}

const browser = await chromium.launch({ headless: true });
const images = {};
try {
  for (const [id, view] of reviewViews) {
    const imagePath = resolve(visualRoot, view.path);
    const png = await readFile(imagePath);
    assert.deepEqual(
      png.subarray(0, 8),
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      `${id}: PNG`,
    );
    const viewport = index.viewports[view.viewport];
    assert.equal(png.readUInt32BE(16), viewport.width, `${id}: width`);
    assert.equal(png.readUInt32BE(20), viewport.height, `${id}: height`);
    images[id] = {
      path: view.path,
      sha256: createHash('sha256').update(png).digest('hex'),
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: index.deviceScaleFactor,
    };
  }
  const current = {
    version: 1,
    sourceSha: execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
    }).trim(),
    capturedAt: new Date().toISOString(),
    environment: {
      os: `${os.type()} ${os.release()} (${process.platform}/${process.arch})`,
      browser: `Chromium ${browser.version()}`,
      playwright: JSON.parse(
        await readFile(
          resolve(root, 'node_modules/@playwright/test/package.json'),
          'utf8',
        ),
      ).version,
      node: process.version,
      locale: 'en-US',
      timezone: 'Asia/Jakarta',
    },
    approvalStatus: approval.status,
    approvedImageHashesMatch:
      approval.status === 'approved'
        ? Object.keys(images).length ===
            Object.keys(approval.images ?? {}).length &&
          Object.entries(images).every(
            ([id, image]) =>
              approvedReviewSha256(approval, id) === image.sha256,
          )
        : null,
    viewCount: reviewViews.length,
    images,
  };
  const compareIndex = process.argv.indexOf('--compare');
  if (compareIndex >= 0) {
    const priorPath = resolve(process.argv[compareIndex + 1]);
    const prior = JSON.parse(await readFile(priorPath, 'utf8'));
    assert.equal(
      prior.sourceSha,
      current.sourceSha,
      'capture source SHA matches',
    );
    assert.deepEqual(
      prior.environment,
      current.environment,
      'capture environment matches',
    );
    assert.deepEqual(
      prior.images,
      current.images,
      'all indexed PNG bytes match the previous capture',
    );
    process.stdout.write(
      `Stable screenshot bytes: ${reviewViews.length}/${reviewViews.length} matched ${priorPath}\n`,
    );
  } else {
    const outputIndex = process.argv.indexOf('--output');
    const outputPath =
      outputIndex < 0
        ? resolve(visualRoot, 'capture-manifest.json')
        : resolve(process.argv[outputIndex + 1]);
    await import('node:fs/promises').then(({ mkdir }) =>
      mkdir(dirname(outputPath), { recursive: true }),
    );
    await writeFile(outputPath, JSON.stringify(current, null, 2) + '\n');
    // F4 follow-up M3: a recaptured image with different bytes loses its
    // approval, and the set returns to awaiting-owner.
    if (outputIndex < 0) {
      const { approval: next, invalidated } = invalidateRecapturedApproval(
        approval,
        images,
      );
      if (invalidated.length > 0) {
        await writeFile(
          resolve(visualRoot, 'approval.json'),
          JSON.stringify(next, null, 2) + '\n',
        );
        process.stdout.write(
          `Approval invalidated for ${invalidated.length} recaptured image(s): ${invalidated.join(', ')}\n`,
        );
      }
    }
    process.stdout.write(
      `Recorded ${reviewViews.length} indexed PNG hashes in ${outputPath}\n`,
    );
  }
} finally {
  await browser.close();
}
