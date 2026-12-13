import { readFileSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { RuntimeConfigurationError } from './configuration-error.js';

// Every sensitive environment key that may be supplied through a Docker
// secret instead of a plaintext variable: `KEY_FILE` points at the mounted
// secret and takes the place of `KEY`. The list is exhaustive on purpose —
// a key absent from it can never be file-backed, so a typo fails closed.
export const SECRET_ENV_KEYS = Object.freeze([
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
  'TAVILY_API_KEY',
  'SMTP_URL',
  'SENTRY_DSN',
] as const);

// Resolves `*_FILE` indirections for every supported secret key. Fail-closed:
// any conflict, malformed path, unreadable or non-regular file, or empty
// content throws RuntimeConfigurationError naming only the logical key —
// never the path, the OS error, or any file bytes.
export function resolveSecretEnv(
  env: Record<string, string | undefined>,
): Record<string, string | undefined> {
  const resolved = { ...env };
  for (const key of SECRET_ENV_KEYS) {
    const fileKey = `${key}_FILE`;
    const direct = env[key];
    const file = env[fileKey];
    if (
      typeof direct === 'string' &&
      direct.length > 0 &&
      typeof file === 'string' &&
      file.length > 0
    )
      throw new RuntimeConfigurationError([key]);
    if (typeof file !== 'string' || file.length === 0) continue;
    let contents: string;
    try {
      if (!isAbsolute(file) || !statSync(file).isFile())
        throw new RuntimeConfigurationError([key]);
      contents = readFileSync(file, 'utf8');
    } catch (error) {
      if (error instanceof RuntimeConfigurationError) throw error;
      throw new RuntimeConfigurationError([key]);
    }
    const value = contents.replace(/\r?\n$/u, '');
    if (value.trim() === '') throw new RuntimeConfigurationError([key]);
    resolved[key] = value;
  }
  return resolved;
}
