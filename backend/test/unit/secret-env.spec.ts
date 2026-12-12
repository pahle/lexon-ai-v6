import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import {
  resolveSecretEnv,
  SECRET_ENV_KEYS,
} from '../../src/config/secret-env.js';
import { RuntimeConfigurationError } from '../../src/config/configuration-error.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';
import { authConfigEnvironment } from '../setup/auth-environment.js';

const directory = mkdtempSync(join(tmpdir(), 'lexon-secret-env-'));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

function fixture(name: string, contents: string): string {
  const path = join(directory, name);
  writeFileSync(path, contents);
  return path;
}

const KEY = 'AUTH_SECRET';
const FILE_KEY = 'AUTH_SECRET_FILE';

it('covers exactly the documented sensitive keys', () => {
  expect([...SECRET_ENV_KEYS].sort()).toEqual(
    [
      'DATABASE_APP_URL',
      'DATABASE_AUTH_URL',
      'DATABASE_ADMIN_URL',
      'DATABASE_MIGRATOR_URL',
      'LEXON_SETUP_DATABASE_URL',
      'DATABASE_APP_PASSWORD',
      'DATABASE_AUTH_PASSWORD',
      'DATABASE_MIGRATOR_PASSWORD',
      'DATABASE_SETUP_PASSWORD',
      'VALKEY_QUEUE_URL',
      'VALKEY_STREAMS_URL',
      'VALKEY_LIMITER_URL',
      'VALKEY_PASSWORD',
      'AUTH_SECRET',
      'AUTH_AUDIT_HMAC_SECRET',
      'DOCUMENT_OBJECT_KEK',
      'S3_ACCESS_KEY',
      'S3_SECRET_KEY',
      'OPENROUTER_API_KEY',
      'SMTP_URL',
      'TAVILY_API_KEY',
      'SENTRY_DSN',
    ].sort(),
  );
});

it('passes a direct value through unchanged when no file is configured', () => {
  const env = { [KEY]: 'direct-value' };
  expect(resolveSecretEnv(env)[KEY]).toBe('direct-value');
});

it('passes an unset key through unchanged', () => {
  expect(resolveSecretEnv({})[KEY]).toBeUndefined();
});

it('reads a secret file and strips one trailing CRLF', () => {
  const path = fixture('crlf.secret', 'file-value\r\n');
  const resolved = resolveSecretEnv({ [FILE_KEY]: path });
  expect(resolved[KEY]).toBe('file-value');
});

it('strips one trailing LF', () => {
  const path = fixture('lf.secret', 'file-value\n');
  expect(resolveSecretEnv({ [FILE_KEY]: path })[KEY]).toBe('file-value');
});

it('preserves interior and leading whitespace exactly', () => {
  const path = fixture('padded.secret', '  spaced value \n');
  expect(resolveSecretEnv({ [FILE_KEY]: path })[KEY]).toBe('  spaced value ');
});

it('throws when both the direct value and the file are set', () => {
  const path = fixture('conflict.secret', 'file-value\n');
  expect(() =>
    resolveSecretEnv({ [KEY]: 'direct-value', [FILE_KEY]: path }),
  ).toThrow(RuntimeConfigurationError);
  try {
    resolveSecretEnv({ [KEY]: 'direct-value', [FILE_KEY]: path });
    expect.unreachable();
  } catch (error) {
    expect((error as RuntimeConfigurationError).fields).toEqual([KEY]);
  }
});

it('treats empty-string direct and file values as unset', () => {
  expect(resolveSecretEnv({ [KEY]: '', [FILE_KEY]: '' })[KEY]).toBe('');
});

it('rejects a relative file path', () => {
  expect(() => resolveSecretEnv({ [FILE_KEY]: 'relative/secret' })).toThrow(
    RuntimeConfigurationError,
  );
});

it('rejects a missing file', () => {
  expect(() =>
    resolveSecretEnv({ [FILE_KEY]: join(directory, 'does-not-exist') }),
  ).toThrow(RuntimeConfigurationError);
});

it('rejects a directory path', () => {
  const subdir = join(directory, 'a-directory');
  mkdirSync(subdir);
  expect(() => resolveSecretEnv({ [FILE_KEY]: subdir })).toThrow(
    RuntimeConfigurationError,
  );
});

it('rejects an empty file', () => {
  const path = fixture('empty.secret', '');
  expect(() => resolveSecretEnv({ [FILE_KEY]: path })).toThrow(
    RuntimeConfigurationError,
  );
});

it('rejects a newline-only file', () => {
  const path = fixture('newline-only.secret', '\n');
  expect(() => resolveSecretEnv({ [FILE_KEY]: path })).toThrow(
    RuntimeConfigurationError,
  );
});

it('rejects a whitespace-only file', () => {
  const path = fixture('whitespace-only.secret', '   \n');
  expect(() => resolveSecretEnv({ [FILE_KEY]: path })).toThrow(
    RuntimeConfigurationError,
  );
});

it('never leaks the file path, OS error, or secret bytes in error messages', () => {
  const sentinel = 'PRIVATE_SENTINEL_BYTES';
  const secretPath = fixture('sentinel.secret', `${sentinel}\n`);
  const missingPath = join(directory, 'missing-sentinel-file');
  const attempts: Array<() => void> = [
    () => resolveSecretEnv({ [KEY]: 'x', [FILE_KEY]: secretPath }),
    () => resolveSecretEnv({ [FILE_KEY]: missingPath }),
    () => resolveSecretEnv({ [FILE_KEY]: 'relative-path' }),
  ];
  for (const attempt of attempts) {
    try {
      attempt();
      expect.unreachable();
    } catch (error) {
      const rendered = `${String(error)} ${JSON.stringify(error)}`;
      expect(rendered).not.toContain(sentinel);
      expect(rendered).not.toContain(secretPath);
      expect(rendered).not.toContain(missingPath);
      expect(rendered).not.toMatch(/ENOENT|EACCES|ENOENT/);
      expect((error as RuntimeConfigurationError).fields).toEqual([KEY]);
    }
  }
});

const base = {
  DATABASE_APP_URL: 'postgresql://app:secret@localhost/test',
  VALKEY_QUEUE_URL: 'redis://:secret@localhost:6379/0',
  VALKEY_STREAMS_URL: 'redis://:secret@localhost:6379/1',
  VALKEY_LIMITER_URL: 'redis://:secret@localhost:6379/2',
  S3_ENDPOINT: 'http://localhost:8333',
  S3_BUCKET: 'test',
  S3_REGION: 'us-east-1',
  DOCUMENT_OBJECT_KEK: Buffer.alloc(32, 3).toString('base64'),
  DOCUMENT_OBJECT_KEK_KID: 'test-v1',
};

it('loadRuntimeConfig accepts secrets provided exclusively through files', () => {
  const accessKey = fixture('s3-access.secret', 'file-access-key\n');
  const secretKey = fixture('s3-secret.secret', 'file-secret-key\n');
  const authSecret = fixture(
    'auth.secret',
    'file-auth-secret-value-padded-to-32-bytes\n',
  );
  const hmac = fixture(
    'hmac.secret',
    'file-hmac-secret-value-padded-to-32-bytes\n',
  );
  const config = loadRuntimeConfig('api', {
    ...base,
    ...authConfigEnvironment(),
    AUTH_SECRET: undefined,
    AUTH_AUDIT_HMAC_SECRET: undefined,
    S3_ACCESS_KEY: undefined,
    S3_SECRET_KEY: undefined,
    S3_ACCESS_KEY_FILE: accessKey,
    S3_SECRET_KEY_FILE: secretKey,
    AUTH_SECRET_FILE: authSecret,
    AUTH_AUDIT_HMAC_SECRET_FILE: hmac,
  });
  expect(config.storage.accessKey).toBe('file-access-key');
  expect(config.storage.secretKey).toBe('file-secret-key');
});

it('loadRuntimeConfig rejects conflicting direct and file secrets', () => {
  const secretKey = fixture('s3-conflict.secret', 'file-secret-key\n');
  expect(() =>
    loadRuntimeConfig('api', {
      ...base,
      ...authConfigEnvironment(),
      S3_ACCESS_KEY: 'key',
      S3_SECRET_KEY: 'direct-secret',
      S3_SECRET_KEY_FILE: secretKey,
    }),
  ).toThrow(RuntimeConfigurationError);
});
