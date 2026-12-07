import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { resolvePushChangedPaths } from '../chat-load-changed-paths.mjs';

function fixtureRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'chat-load-paths-'));
  const git = (args) =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  git(['init', '-q']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'test']);
  writeFileSync(join(dir, 'a.txt'), 'one');
  git(['add', '.']);
  git(['commit', '-qm', 'first']);
  const first = git(['rev-parse', 'HEAD']).trim();
  writeFileSync(join(dir, 'b.txt'), 'two');
  git(['add', '.']);
  git(['commit', '-qm', 'second']);
  const second = git(['rev-parse', 'HEAD']).trim();
  return { dir, first, second };
}

test('normal before..head diff lists the changed files', () => {
  const { dir, first, second } = fixtureRepo();
  assert.deepEqual(
    resolvePushChangedPaths({ before: first, head: second, cwd: dir }),
    ['b.txt'],
  );
});

test('zero before falls back to the full head tree', () => {
  const { dir, second } = fixtureRepo();
  const paths = resolvePushChangedPaths({
    before: '0000000000000000000000000000000000000000',
    head: second,
    cwd: dir,
  });
  assert.ok(paths.includes('a.txt') && paths.includes('b.txt'));
});

test('orphaned before falls back to the full head tree instead of throwing', () => {
  const { dir, second } = fixtureRepo();
  const orphaned = '0123456789abcdef0123456789abcdef01234567';
  const paths = resolvePushChangedPaths({
    before: orphaned,
    head: second,
    cwd: dir,
  });
  assert.ok(paths.includes('a.txt') && paths.includes('b.txt'));
});
