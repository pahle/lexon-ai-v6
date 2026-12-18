import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const pkg = JSON.parse(readFileSync('word-add-in/package.json', 'utf8'));
const rootPkg = JSON.parse(readFileSync('package.json', 'utf8'));
const rootVitest = readFileSync('vitest.config.ts', 'utf8');
const ci = readFileSync('.github/workflows/ci.yml', 'utf8');

test('word-add-in is a private workspace package with the Lexon name', () => {
  assert.equal(pkg.name, '@lexon/word-add-in');
  assert.equal(pkg.private, true);
});

test('word-add-in dependency versions are exact pins', () => {
  const all = { ...pkg.dependencies, ...pkg.devDependencies };
  assert.ok(Object.keys(all).length > 0, 'expected dependencies');
  for (const [name, version] of Object.entries(all)) {
    if (version.startsWith('workspace:')) continue;
    assert.match(
      version,
      /^\d+\.\d+\.\d+$/,
      `${name} must be an exact pin, got ${version}`,
    );
  }
});

test('word-add-in pins match the F19 technology decisions', () => {
  const all = { ...pkg.dependencies, ...pkg.devDependencies };
  assert.equal(all['@types/office-js'], '1.0.618');
  assert.equal(all.webpack, '5.113.0');
  assert.equal(all['webpack-cli'], '7.3.3');
  assert.equal(all.react, '19.3.1');
  assert.equal(all['react-dom'], '19.3.1');
  assert.equal(all['@types/react'], '19.3.0');
});

test('word-add-in zod matches the uniform workspace Zod 4 pin', () => {
  for (const other of ['backend', 'shared', 'frontend']) {
    const manifest = JSON.parse(readFileSync(`${other}/package.json`, 'utf8'));
    const theirs = {
      ...manifest.dependencies,
      ...manifest.devDependencies,
    }.zod;
    assert.equal(pkg.dependencies.zod, theirs);
  }
  assert.match(pkg.dependencies.zod, /^4\./);
});

test('word-add-in uses the single workspace TypeScript 6 without overriding it', () => {
  const rootAll = { ...rootPkg.dependencies, ...rootPkg.devDependencies };
  assert.match(rootAll.typescript, /^6\./);
  const all = { ...pkg.dependencies, ...pkg.devDependencies };
  assert.equal(
    all.typescript ?? rootAll.typescript,
    rootAll.typescript,
    'word-add-in must not diverge from the workspace TypeScript pin',
  );
});

test('word-add-in depends only on contracts plus runtime UI libraries', () => {
  const allowedDeps = new Set([
    '@lexon/contracts',
    'react',
    'react-dom',
    'zod',
  ]);
  for (const name of Object.keys(pkg.dependencies)) {
    assert.ok(allowedDeps.has(name), `unexpected runtime dependency ${name}`);
  }
});

test('root vitest workspace includes the word-add-in project', () => {
  assert.match(rootVitest, /['"]word-add-in\/vitest\.config\.ts['"]/);
});

test('word-add-in declares its own vitest project config', () => {
  const config = readFileSync('word-add-in/vitest.config.ts', 'utf8');
  assert.match(config, /include/);
});

test('CI package quality-gate loop covers word-add-in', () => {
  assert.match(ci, /for package in [^\n]*word-add-in/);
});

test('word-add-in scripts run lint, typecheck, test, and build', () => {
  for (const script of ['lint', 'typecheck', 'test', 'build']) {
    assert.ok(pkg.scripts[script], `missing script ${script}`);
  }
});
