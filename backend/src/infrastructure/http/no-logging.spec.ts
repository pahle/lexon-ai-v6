import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// K3 static guard (F11 spec S16): the validated HTTP client handles attacker-
// controlled URLs and potentially sensitive destinations — it must never log.
// Typed errors carry the failure, never a log line.
describe('validated HTTP client zero-logging guard', () => {
  for (const file of [
    'backend/src/infrastructure/http/validated-http-client.ts',
    'backend/src/infrastructure/http/ip-blocklist.ts',
  ]) {
    it(`${file} contains no logging`, () => {
      const source = readFileSync(
        new URL(`../../../../${file}`, import.meta.url),
        'utf8',
      );
      for (const forbidden of [
        'console.log',
        'console.warn',
        'console.error',
        'console.info',
        'console.debug',
        'logger.',
        'Logger',
      ]) {
        expect(
          source.includes(forbidden),
          `${file} must not contain ${forbidden}`,
        ).toBe(false);
      }
    });
  }
});
