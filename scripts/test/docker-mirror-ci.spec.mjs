import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildkitCreateArgs,
  buildkitMirrorConfig,
  mergeDockerDaemonConfig,
} from '../configure-docker-mirror.mjs';
import { readContainerImages } from '../container-images.mjs';

test('BuildKit mirror config redirects docker.io through the Google cache only', () => {
  assert.equal(
    buildkitMirrorConfig(),
    '[registry."docker.io"]\n  mirrors = ["mirror.gcr.io"]\n',
  );
});

test('daemon config merge preserves existing settings and adds the mirror once', () => {
  const merged = JSON.parse(
    mergeDockerDaemonConfig(
      '{"features":{"buildkit":true},"registry-mirrors":["https://mirror.gcr.io"]}',
    ),
  );
  assert.deepEqual(merged, {
    features: { buildkit: true },
    'registry-mirrors': ['https://mirror.gcr.io'],
  });
  const empty = JSON.parse(mergeDockerDaemonConfig(''));
  assert.deepEqual(empty['registry-mirrors'], ['https://mirror.gcr.io']);
});

test('builder creation uses the pinned BuildKit image and loads compose images locally', () => {
  const image = readContainerImages('config/container-images.env').buildkit;
  assert.match(image, /^moby\/buildkit:v0.33.1@sha256:[a-f0-9]{64}$/u);
  const args = buildkitCreateArgs('/tmp/buildkitd.toml', image, 'lexon-test');
  assert.deepEqual(args, [
    'create',
    '--use',
    '--bootstrap',
    '--name',
    'lexon-test',
    '--driver',
    'docker-container',
    '--driver-opt',
    `image=${image}`,
    '--driver-opt',
    'default-load=true',
    '--buildkitd-config',
    '/tmp/buildkitd.toml',
  ]);
});

test('Docker-using hosted workflows configure the mirror before dependency installation', () => {
  for (const path of [
    '.github/workflows/ci.yml',
    '.github/workflows/f4-search-benchmark.yml',
    '.github/workflows/f6-list-gate.yml',
    '.github/workflows/chat-sse-load.yml',
    '.github/workflows/real-evals.yml',
  ]) {
    const text = readFileSync(path, 'utf8');
    const configure = text.indexOf('node scripts/configure-docker-mirror.mjs');
    const install = text.indexOf('pnpm install --frozen-lockfile');
    assert.ok(configure >= 0, `${path} configures the mirror`);
    assert.ok(
      install > configure,
      `${path} configures it before install/test work`,
    );
  }
});

test('tabular calibration requires exact-head operator authorization', () => {
  const workflow = readFileSync('.github/workflows/real-evals.yml', 'utf8');
  assert.match(workflow, /tabular_calibration_head_sha/);
  assert.match(workflow, /AUTHORIZE-TABULAR-CALIBRATION/);
  assert.match(workflow, /inputs\.tabular_calibration_head_sha == github\.sha/);
  assert.match(
    workflow,
    /inputs\.tabular_calibration_authorization == 'AUTHORIZE-TABULAR-CALIBRATION'/,
  );
});
