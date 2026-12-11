import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { readContainerImages } from '../container-images.mjs';

const root = new URL('../../', import.meta.url).pathname;
const images = readContainerImages(join(root, 'config/container-images.env'));
const read = (path) => readFileSync(join(root, path), 'utf8');

test('postgres Dockerfile installs pinned pgbackrest and preserves text-search data', () => {
  const dockerfile = read('infra/postgres/Dockerfile');
  assert.match(
    dockerfile,
    /apt-get install -y --no-install-recommends(?:\s|\\\n)+pgbackrest=2\.60\.1-1\.pgdg12\+1/u,
    'pgbackrest is pinned exactly',
  );
  assert.match(
    dockerfile,
    /rm -rf \/var\/lib\/apt\/lists\/\*/u,
    'apt lists are cleaned',
  );
  assert.match(dockerfile, /indonesian\.stop/u);
  assert.match(dockerfile, /lexon_legal\.syn/u);
  assert.match(
    dockerfile,
    /\/var\/log\/pgbackrest/u,
    'pgbackrest log directory is created',
  );
  assert.match(
    dockerfile,
    /\/var\/spool\/pgbackrest/u,
    'pgbackrest spool directory is created',
  );
});

test('postgresql.prod.conf enables WAL archiving with the pgbackrest archive command', () => {
  const conf = read('infra/backup/postgresql.prod.conf');
  assert.match(conf, /^shared_buffers\s*=\s*'?1GB'?/mu);
  assert.match(conf, /^wal_level\s*=\s*replica/mu);
  assert.match(conf, /^archive_mode\s*=\s*on/mu);
  assert.match(conf, /^archive_timeout\s*=\s*900/mu);
  assert.match(
    conf,
    /^archive_command\s*=\s*'pgbackrest --config=\/etc\/pgbackrest\/pgbackrest\.conf --stanza=lexon archive-push %p'/mu,
  );
  assert.match(conf, /^statement_timeout\s*=\s*'?10000'?/mu);
});

test('pgbackrest.conf.tmpl is encrypted, time-retained, and credential-free', () => {
  const tmpl = read('infra/backup/pgbackrest.conf.tmpl');
  for (const line of [
    'repo1-type=s3',
    'repo1-cipher-type=aes-256-cbc',
    'repo1-retention-full-type=time',
    'repo1-retention-full=35',
    'repo1-s3-uri-style=path',
    'start-fast=y',
    'archive-async=y',
    'process-max=2',
  ])
    assert.ok(tmpl.includes(line), `pgbackrest.conf.tmpl sets ${line}`);
  for (const placeholder of [
    '__REPO1_S3_BUCKET__',
    '__REPO1_S3_ENDPOINT__',
    '__REPO1_S3_REGION__',
    '__REPO1_S3_KEY__',
    '__REPO1_S3_KEY_SECRET__',
    '__REPO1_CIPHER_PASS__',
  ])
    assert.ok(tmpl.includes(placeholder), `uses ${placeholder}`);
  assert.doesNotMatch(tmpl, /BEGIN|PRIVATE KEY|password\s*=\s*[^\s_<]/iu);
});

test('rclone.conf.tmpl wraps the off-site s3 remote in crypt', () => {
  const tmpl = read('infra/backup/rclone.conf.tmpl');
  assert.match(tmpl, /type = s3/u);
  assert.match(tmpl, /type = crypt/u);
  assert.match(tmpl, /filename_encryption = standard/u);
  assert.match(tmpl, /directory_name_encryption = true/u);
  assert.doesNotMatch(tmpl, /BEGIN|PRIVATE KEY/iu);
});

test('backup scripts are executable, strict, and secret-free', () => {
  for (const script of [
    'infra/backup/pgbackrest-backup.sh',
    'infra/backup/rclone-sync.sh',
    'infra/backup/restore.sh',
  ]) {
    const mode = statSync(join(root, script)).mode & 0o777;
    assert.equal(mode, 0o755, `${script} is executable`);
    const body = read(script);
    assert.match(body, /set -eu/u, `${script} uses set -eu`);
    assert.doesNotMatch(
      body,
      /BEGIN [A-Z ]*PRIVATE KEY/iu,
      `${script} carries no plaintext key material`,
    );
  }
});

test('rclone-sync.sh runs the pinned image hardened and propagates deletions', () => {
  const body = read('infra/backup/rclone-sync.sh');
  assert.match(body, /config\/container-images\.env/u, 'loads the manifest');
  assert.match(body, /--user[ =]1000:1000/u);
  assert.match(body, /--read-only/u);
  assert.match(body, /--cap-drop[ =]ALL/u);
  assert.match(body, /no-new-privileges:true/u);
  assert.match(body, /rclone sync/u);
  assert.match(body, /--fast-list/u);
  assert.match(body, /umask 077/u);
});

test('backup-egress Caddyfile validates and forwards only to the backup upstream', () => {
  const file = read('infra/backup/backup-egress.Caddyfile');
  assert.match(file, /admin off/u);
  assert.match(file, /\{\$BACKUP_S3_UPSTREAM\}/u);
  assert.doesNotMatch(file, /reverse_proxy\s+\*|respond \*|file_server/u);
  const result = execFileSync(
    'docker',
    [
      'run',
      '--rm',
      '-v',
      `${root}infra/backup/backup-egress.Caddyfile:/etc/caddy/Caddyfile:ro`,
      '-e',
      'BACKUP_S3_UPSTREAM=backup-s3.example.test',
      images.caddy,
      'caddy',
      'validate',
      '--config',
      '/etc/caddy/Caddyfile',
      '--adapter',
      'caddyfile',
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  assert.match(result, /valid/iu);
});

test('restore.sh fails closed without a deletion-ledger replay', () => {
  const body = read('infra/backup/restore.sh');
  assert.match(body, /--ledger-file/u);
  assert.match(body, /deletion-ledger/u);
  assert.match(body, /replay/u);
});
