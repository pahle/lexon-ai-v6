import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readContainerImages } from './container-images.mjs';

export function buildkitMirrorConfig() {
  return '[registry."docker.io"]\n  mirrors = ["mirror.gcr.io"]\n';
}

export function mergeDockerDaemonConfig(existing) {
  const parsed = existing.trim() ? JSON.parse(existing) : {};
  const mirrors = new Set(
    Array.isArray(parsed['registry-mirrors']) ? parsed['registry-mirrors'] : [],
  );
  mirrors.add('https://mirror.gcr.io');
  return `${JSON.stringify({ ...parsed, 'registry-mirrors': [...mirrors] }, null, 2)}\n`;
}

export function buildkitCreateArgs(configPath, image, name) {
  return [
    'create',
    '--use',
    '--bootstrap',
    '--name',
    name,
    '--driver',
    'docker-container',
    '--driver-opt',
    `image=${image}`,
    '--driver-opt',
    'default-load=true',
    '--buildkitd-config',
    configPath,
  ];
}

function run(command, args, options = {}) {
  execFileSync(command, args, { stdio: 'inherit', ...options });
}

function main() {
  if (process.env.CI !== 'true')
    throw new Error('Docker mirror bootstrap is limited to CI runners');
  if (process.platform !== 'linux')
    throw new Error('Docker mirror bootstrap requires a Linux runner');

  let existing = '';
  try {
    existing = readFileSync('/etc/docker/daemon.json', 'utf8');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  writeFileSync(
    '/tmp/lexon-docker-daemon.json',
    mergeDockerDaemonConfig(existing),
    {
      mode: 0o600,
    },
  );
  run('sudo', [
    '-n',
    'cp',
    '/tmp/lexon-docker-daemon.json',
    '/etc/docker/daemon.json',
  ]);
  run('sudo', ['-n', 'service', 'docker', 'restart']);
  run('docker', ['info', '--format', '{{.ServerVersion}}'], { stdio: 'pipe' });

  const configPath = '/tmp/lexon-buildkitd.toml';
  writeFileSync(configPath, buildkitMirrorConfig(), { mode: 0o600 });
  const images = readContainerImages('config/container-images.env');
  const name = `lexon-ci-mirror-${process.env.GITHUB_RUN_ID ?? process.pid}`;
  run('docker', [
    'buildx',
    ...buildkitCreateArgs(configPath, images.buildkit, name),
  ]);
  console.error(`Docker Hub mirror builder ${name} is active`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
