import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('../..', import.meta.url));
const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

function playwrightConfig() {
  const result = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import config from './playwright.config.ts';process.stdout.write(JSON.stringify(config))",
    ],
    { cwd: root, encoding: 'utf8', env: { CI: 'true' } },
  );
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('playwright retries are disabled globally and never re-enabled per project', () => {
  const config = playwrightConfig();
  assert.equal(config.retries ?? 0, 0);
  for (const project of config.projects ?? [])
    assert.equal(project.retries ?? 0, 0, `${project.name} re-enables retries`);
});

test('vitest configs do not enable test retries', () => {
  const candidates = [
    'vitest.config.ts',
    'backend/vitest.config.ts',
    'backend/vitest.tabular-calibration.config.ts',
    'frontend/vitest.config.ts',
    'evals/vitest.config.ts',
    'word-add-in/vitest.config.ts',
  ];
  for (const path of candidates) {
    let source;
    try {
      source = read(path);
    } catch {
      continue;
    }
    assert.equal(
      /\bretry\s*:/u.test(source),
      false,
      `${path} configures a Vitest retry`,
    );
  }
});

test('ordinary workflows do not mask failures with retries or ignored test outcomes', () => {
  const directory = new URL('../../.github/workflows/', import.meta.url);
  for (const name of readdirSync(directory)) {
    if (!name.endsWith('.yml') && !name.endsWith('.yaml')) continue;
    if (name === 'flake-round.yml') continue;
    const source = read(`.github/workflows/${name}`);
    assert.equal(
      /uses:\s*[^\n#]*retry/iu.test(source),
      false,
      `${name} uses a retry action`,
    );
    assert.equal(
      /continue-on-error\s*:\s*true/u.test(source),
      false,
      `${name} ignores a failing step`,
    );
    assert.equal(
      /(^|\s)until\s|\bseq\s+\d+/u.test(source),
      false,
      `${name} contains a shell retry loop`,
    );
  }
});

test('flake-round is manual-only and carries the F repetition lanes and artifacts', () => {
  const source = read('.github/workflows/flake-round.yml');
  const triggerBlock =
    source.match(/^on:\n(?<block>(?: {2}.*\n)+)/mu)?.groups?.block ?? '';
  assert.ok(triggerBlock.includes('workflow_dispatch:'));
  assert.equal(triggerBlock.includes('pull_request:'), false);
  assert.equal(triggerBlock.includes('push:'), false);
  for (const required of [
    'backend/test/e2e/retrieval-citations.spec.ts',
    'backend/test/e2e/chat-thread.spec.ts',
    'restores a failed answer with retry and a cancelled answer with stopped state',
    'evals/test/edit-document-suite.spec.ts',
  ])
    assert.ok(source.includes(required), `flake-round missing ${required}`);
  const lines = source.split('\n');
  for (const lane of [
    'flake-round-retrieval-citations',
    'flake-round-chat-retry-cancel',
    'flake-round-edit-document',
    'flake-round-retrieval-readiness',
  ]) {
    const start = lines.indexOf(`  ${lane}:`);
    assert.notEqual(start, -1, `missing ${lane}`);
    const rest = lines.slice(start + 1);
    const endOffset = rest.findIndex((line) => /^ {2}[a-z0-9-]+:$/u.test(line));
    const body = rest
      .slice(0, endOffset < 0 ? undefined : endOffset)
      .join('\n');
    assert.ok(
      body.includes('if: always()') &&
        body.includes('actions/upload-artifact@'),
      `${lane} does not always upload its artifacts`,
    );
    if (lane === 'flake-round-retrieval-citations')
      assert.ok(body.includes('seq 1 10'), `${lane} is not a x10 lane`);
    if (lane === 'flake-round-retrieval-readiness') {
      assert.ok(body.includes('seq 1 10'), `${lane} is not a x10 lane`);
      assert.ok(
        body.includes(
          'zero-coverage retrieval shows the dedicated honesty warning',
        ),
        `${lane} does not pin the readiness regression test`,
      );
    }
    if (lane === 'flake-round-chat-retry-cancel')
      assert.ok(body.includes('seq 1 20'), `${lane} is not a x20 lane`);
    if (lane === 'flake-round-edit-document')
      assert.ok(body.includes('seq 1 5'), `${lane} is not a x5 lane`);
  }
});
