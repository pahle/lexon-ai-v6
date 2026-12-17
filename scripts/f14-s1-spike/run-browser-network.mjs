import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const root = resolve(new URL('../../', import.meta.url).pathname);
const frontendHarness = join(
  root,
  'frontend/test/spikes/f14-s1-browser/index.html',
);
const temp = await mkdtemp(join(tmpdir(), 'f14-s1-browser-'));
try {
  const fixtureRun = await new Promise((resolvePromise, reject) => {
    const child = spawn(
      'pnpm',
      [
        '--filter',
        '@lexon/backend',
        'exec',
        'node',
        './test/spikes/f14-s1/export-browser-fixture.mjs',
      ],
      { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('exit', (code) =>
      code === 0
        ? resolvePromise(stdout.trim())
        : reject(new Error(stderr || `fixture export exited ${code}`)),
    );
  });
  await writeFile(
    join(root, 'frontend/test/spikes/f14-s1-browser/fixture-bytes.js'),
    `export const fixtureBase64 =\n  '${fixtureRun}';\n`,
  );
  const outDir = join(temp, 'dist');
  await new Promise((resolvePromise, reject) => {
    const child = spawn(
      process.execPath,
      [
        '-e',
        `import { build } from 'vite'; await build({ root: ${JSON.stringify(dirname(frontendHarness))}, logLevel: 'silent', build: { outDir: ${JSON.stringify(outDir)}, emptyOutDir: true, rollupOptions: { input: ${JSON.stringify(frontendHarness)} } } });`,
      ],
      { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('exit', (code) =>
      code === 0
        ? resolvePromise()
        : reject(new Error(stderr || `vite exited ${code}`)),
    );
  });

  const types = new Map([
    ['.html', 'text/html'],
    ['.js', 'text/javascript'],
    ['.css', 'text/css'],
    ['.map', 'application/json'],
    ['.wasm', 'application/wasm'],
  ]);
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const path = url.pathname === '/' ? '/index.html' : url.pathname;
    try {
      const file = await readFile(join(outDir, path));
      response.writeHead(200, {
        'content-type': types.get(extname(path)) ?? 'application/octet-stream',
      });
      response.end(file);
    } catch {
      response.writeHead(404);
      response.end('not found');
    }
  });
  await new Promise((resolvePromise) =>
    server.listen(0, '127.0.0.1', resolvePromise),
  );
  const port = server.address().port;

  const browser = await chromium.launch({ headless: true });
  const requests = [];
  const failures = [];
  const pageErrors = [];
  let trackedChanges;
  let commentActions;
  let reviewActions;
  try {
    const page = await browser.newPage();
    page.on('request', (request) => requests.push(request.url()));
    page.on('requestfailed', (request) =>
      failures.push(
        `${request.url()}: ${request.failure()?.errorText ?? 'failed'}`,
      ),
    );
    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error')
        pageErrors.push(`console: ${message.text()}`);
    });
    await page.goto(`http://127.0.0.1:${port}/index.html`, {
      waitUntil: 'load',
    });
    try {
      await page.waitForFunction(
        () => window.__f14Status === 'ready' || window.__f14Status === 'error',
        null,
        { timeout: 15000 },
      );
    } catch (error) {
      const debug = await page
        .evaluate(() => ({
          status: window.__f14Status,
          error: window.__f14Error,
          body: document.body.innerHTML.slice(0, 1000),
        }))
        .catch(() => null);
      console.error(
        JSON.stringify({ debug, requests, failures, pageErrors }, null, 2),
      );
      throw error;
    }
    const status = await page.evaluate(() => ({
      status: window.__f14Status,
      error: window.__f14Error,
    }));
    assert.equal(
      status.status,
      'ready',
      status.error ?? 'editor did not mount',
    );
    trackedChanges = await page.evaluate(() => window.__f14TrackedChanges);
    assert.ok(trackedChanges, 'tracked-change probe did not run');
    assert.ok(
      trackedChanges.beforeReload.length > 0,
      'fixture has no tracked changes',
    );
    assert.deepEqual(
      trackedChanges.afterReload,
      trackedChanges.beforeReload,
      'tracked-change identifiers changed across a save/reload cycle',
    );

    const initialReview = await page.evaluate(() =>
      window.__f14ReviewApi.state(),
    );
    assert.equal(initialReview.ready, true, 'review hook is not ready');
    const topLevelComments = (state) =>
      state.items.filter(
        (item) => item.kind === 'comment' && item.isThreadChild === false,
      );
    const initialCommentCount = topLevelComments(initialReview).length;
    assert.equal(initialCommentCount, 0, 'fixture unexpectedly has a comment');
    const commentReturned = await page.evaluate(
      ({ query, text }) => window.__f14ReviewApi.commentOnMatch(query, text),
      {
        query: 'Confidential information',
        text: 'Confirm the disclosure scope.',
      },
    );
    assert.equal(commentReturned, true, 'browser comment create was refused');
    await page.waitForFunction(
      () =>
        window.__f14ReviewApi
          .state()
          .items.some(
            (item) => item.kind === 'comment' && item.isThreadChild === false,
          ),
      null,
      { timeout: 5000 },
    );
    const afterComment = await page.evaluate(() =>
      window.__f14ReviewApi.state(),
    );
    const comment = topLevelComments(afterComment)[0];
    assert.ok(comment, 'browser comment did not appear in review items');
    assert.equal(comment.resolved, false, 'new comment starts resolved');
    const replyReturned = await page.evaluate(
      ({ key, text }) => window.__f14ReviewApi.replyKey(key, text),
      { key: comment.key, text: 'Check the signed order form.' },
    );
    assert.equal(replyReturned, true, 'browser comment reply was refused');
    await page.waitForFunction(
      (key) =>
        window.__f14ReviewApi.state().items.find((item) => item.key === key)
          ?.replyCount === 1,
      comment.key,
      { timeout: 5000 },
    );
    const afterReply = await page.evaluate(() => window.__f14ReviewApi.state());
    const replied = topLevelComments(afterReply)[0];
    const resolveReturned = await page.evaluate(
      (key) => window.__f14ReviewApi.resolveKey(key),
      comment.key,
    );
    assert.equal(resolveReturned, true, 'browser comment resolve was refused');
    await page.waitForFunction(
      (key) =>
        window.__f14ReviewApi.state().items.find((item) => item.key === key)
          ?.resolved === true,
      comment.key,
      { timeout: 5000 },
    );
    const afterResolve = await page.evaluate(() =>
      window.__f14ReviewApi.state(),
    );
    const reopenReturned = await page.evaluate(
      (key) => window.__f14ReviewApi.reopenKey(key),
      comment.key,
    );
    assert.equal(reopenReturned, true, 'browser comment reopen was refused');
    await page.waitForFunction(
      (key) =>
        window.__f14ReviewApi.state().items.find((item) => item.key === key)
          ?.resolved === false,
      comment.key,
      { timeout: 5000 },
    );
    const afterReopen = await page.evaluate(() =>
      window.__f14ReviewApi.state(),
    );
    const removeReturned = await page.evaluate(
      (key) => window.__f14ReviewApi.removeKey(key),
      comment.key,
    );
    assert.equal(removeReturned, true, 'browser comment remove was refused');
    await page.waitForFunction(
      () =>
        window.__f14ReviewApi
          .state()
          .items.every(
            (item) => item.kind !== 'comment' || item.isThreadChild !== false,
          ),
      null,
      { timeout: 5000 },
    );
    const afterRemove = await page.evaluate(() =>
      window.__f14ReviewApi.state(),
    );
    commentActions = {
      initialCommentCount,
      commentReturned,
      afterCommentCount: topLevelComments(afterComment).length,
      replyReturned,
      replyCount: replied?.replyCount ?? 0,
      resolveReturned,
      resolvedAfterResolve: topLevelComments(afterResolve)[0]?.resolved ?? null,
      reopenReturned,
      resolvedAfterReopen: topLevelComments(afterReopen)[0]?.resolved ?? null,
      removeReturned,
      afterRemoveCommentCount: afterRemove.items.filter(
        (item) => item.kind === 'comment',
      ).length,
    };

    const initialRevisions = initialReview.items.filter(
      (item) => item.kind === 'revision',
    );
    assert.equal(initialRevisions.length, 2, 'review hook revision count');
    assert.ok(
      initialRevisions.every((item) => item.readOnly === false),
      'review hook unexpectedly read-only in edit mode',
    );
    const insert = initialRevisions.find(
      (item) => item.revisionKind === 'insert',
    );
    assert.ok(insert, 'review hook lacks the insertion revision');
    const acceptReturned = await page.evaluate(
      (key) => window.__f14ReviewApi.acceptKey(key),
      insert.key,
    );
    assert.equal(acceptReturned, true, 'browser review accept was refused');
    await page.waitForFunction(
      () => window.__f14ReviewApi.state().items.length === 1,
      null,
      { timeout: 5000 },
    );
    const afterAccept = await page.evaluate(() =>
      window.__f14ReviewApi.state(),
    );
    const remaining = afterAccept.items.find(
      (item) => item.kind === 'revision',
    );
    assert.ok(remaining, 'browser review accept removed both revisions');
    const rejectReturned = await page.evaluate(
      (key) => window.__f14ReviewApi.rejectKey(key),
      remaining.key,
    );
    assert.equal(rejectReturned, true, 'browser review reject was refused');
    await page.waitForFunction(
      () => window.__f14ReviewApi.state().items.length === 0,
      null,
      { timeout: 5000 },
    );
    const afterReject = await page.evaluate(() =>
      window.__f14ReviewApi.state(),
    );
    const savedBytes = await page.evaluate(async () => {
      const saved = await window.__f14Editor.save();
      return saved.byteLength;
    });
    assert.ok(savedBytes > 0, 'browser review decision save failed');
    reviewActions = {
      ready: initialReview.ready,
      initialRevisionCount: initialRevisions.length,
      acceptReturned,
      afterAcceptCount: afterAccept.items.length,
      rejectReturned,
      afterRejectCount: afterReject.items.length,
      savedBytes,
    };
    await page.waitForTimeout(1500);
  } finally {
    await browser.close();
    server.close();
  }

  const origin = `http://127.0.0.1:${port}`;
  const outbound = requests.filter(
    (url) =>
      !url.startsWith(origin) &&
      !url.startsWith('data:') &&
      !url.startsWith('blob:'),
  );
  assert.deepEqual(outbound, []);
  assert.deepEqual(
    failures.filter((failure) => !failure.startsWith(origin)),
    [],
  );
  assert.deepEqual(pageErrors, []);
  console.log(
    JSON.stringify(
      {
        requests,
        outbound,
        failures,
        pageErrors,
        trackedChanges,
        commentActions,
        reviewActions,
      },
      null,
      2,
    ),
  );
} finally {
  await rm(temp, { recursive: true, force: true });
}
