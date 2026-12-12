// F20 task 7 (spec S8, brief decision #8 / acceptance criterion 7): the
// operator runbooks are part of the production-ops contract. This test
// keeps them honest — every referenced repository path must exist, and
// every mandatory operational topic must be covered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../../', import.meta.url).pathname;

const RUNBOOKS = [
  'docs/operations/deploy-and-secrets.md',
  'docs/operations/host-hardening.md',
  'docs/operations/backup-and-restore.md',
  'docs/operations/observability.md',
];

// Mandatory topic coverage per runbook (brief/spec operational contract).
const TOPICS = {
  'docs/operations/deploy-and-secrets.md': [
    'provision-secrets.sh',
    '0440',
    '32017',
    'credentials generate',
    'infra/compose.prod.yml',
    'infra/compose.staging.yml',
    'LEXON_SECRETS_DIR',
    'admin-setup',
    'ConcurrentDatabaseReload',
  ],
  'docs/operations/host-hardening.md': [
    'LUKS',
    'freshclam',
    'otel-collector',
    'sentry-relay',
    'backup-egress',
  ],
  'docs/operations/backup-and-restore.md': [
    'pgbackrest',
    'rclone-sync.sh',
    'ops.deletion_ledger',
    'deletion-ledger-command.js',
    'restore.sh',
    'restore-drill.sh',
    'kid',
    '35',
  ],
  'docs/operations/observability.md': [
    'infra/otel-collector/config.yaml',
    'infra/sentry-relay/config.yml',
    'infra/sentry-relay/pii-policy.json',
    '/api/telemetry/sentry-tunnel',
    '70%',
    'lexon.valkey.memory_alarm',
  ],
};

// nftables or ufw must be covered (either tool name is acceptable).
const FIREWALL_RUNBOOK = 'docs/operations/host-hardening.md';

const read = (path) => readFileSync(join(root, path), 'utf8');

test('all four F20 operator runbooks exist', () => {
  for (const runbook of RUNBOOKS)
    assert.ok(existsSync(join(root, runbook)), `${runbook} exists`);
});

test('every backticked repository path referenced in runbooks exists', () => {
  const pathPattern =
    /`((?:infra|config|backend|frontend|shared|docs|scripts)\/[a-zA-Z0-9._/-]+)`/gu;
  for (const runbook of RUNBOOKS) {
    const content = read(runbook);
    const referenced = new Set();
    for (const match of content.matchAll(pathPattern)) {
      const path = match[1];
      // Wildcards, built artifacts, and runtime-created paths are not
      // static repository files.
      if (path.includes('*') || path.includes('dist/')) continue;
      referenced.add(path);
    }
    assert.ok(referenced.size > 0, `${runbook} references repository paths`);
    for (const path of referenced)
      assert.ok(
        existsSync(join(root, path)),
        `${runbook} references ${path}, which must exist`,
      );
  }
});

test('backup secret mode consistency', () => {
  const restore = read('docs/operations/backup-and-restore.md');
  assert.ok(
    restore.includes('mode `0440`'),
    'backup-and-restore.md uses the same 0440 secret mode as provisioning',
  );
  assert.ok(
    !restore.includes('mode `0400`'),
    'backup-and-restore.md must not retain the obsolete 0400 mode',
  );
});

test('relay credential persistence accuracy', () => {
  const observability = read('docs/operations/observability.md');
  assert.ok(
    observability.includes('sentry_relay_credentials'),
    'observability.md names the credential secret operators actually provision',
  );
  assert.ok(
    !observability.includes('mounted config volume'),
    'production Relay has no writable mounted config volume',
  );
});

test('runbooks cover their mandatory operational topics', () => {
  for (const [runbook, topics] of Object.entries(TOPICS)) {
    const content = read(runbook);
    for (const topic of topics)
      assert.ok(
        content.includes(topic),
        `${runbook} covers ${JSON.stringify(topic)}`,
      );
  }
  const deploy = read('docs/operations/deploy-and-secrets.md');
  const secretDirExports =
    deploy.split('export LEXON_SECRETS_DIR=/etc/lexon/secrets').length - 1;
  assert.ok(
    secretDirExports >= 2,
    'deploy-and-secrets.md re-exports LEXON_SECRETS_DIR for the deploy operator after the root provisioning shell',
  );
  const rootShellExit = deploy.indexOf('exit\n```');
  const operatorExport = deploy.indexOf(
    'export LEXON_SECRETS_DIR=/etc/lexon/secrets',
    rootShellExit,
  );
  const relayCredentialsCommand = deploy.indexOf('credentials generate');
  assert.ok(
    operatorExport > rootShellExit && operatorExport < relayCredentialsCommand,
    'operator export precedes the Relay credential generation command',
  );

  const hardening = read(FIREWALL_RUNBOOK);
  assert.ok(
    hardening.includes('nftables') || hardening.includes('ufw'),
    'host-hardening.md covers the host firewall tooling',
  );
  // K3 allowlist coverage in observability.
  const observability = read('docs/operations/observability.md');
  assert.match(
    observability,
    /K3/,
    'observability.md covers the K3 attribute allowlist',
  );
  // Deletion-ledger replay emphasized before reopening traffic.
  const restore = read('docs/operations/backup-and-restore.md');
  assert.match(
    restore,
    /before[^\n]*(Caddy|reopening|traffic)/iu,
    'backup-and-restore.md mandates replay before reopening traffic',
  );
});
