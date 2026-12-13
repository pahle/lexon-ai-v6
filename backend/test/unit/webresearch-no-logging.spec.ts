import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// K3 static guard (F11 spec S16): queries and URLs never enter logs.
describe('webresearch module zero-logging guard', () => {
  for (const file of [
    'backend/src/modules/webresearch/search-provider.ts',
    'backend/src/modules/webresearch/tavily-provider.ts',
    'backend/src/modules/webresearch/webresearch-config.ts',
  ]) {
    it(`${file} contains no logging`, () => {
      const source = readFileSync(
        new URL(`../../../${file}`, import.meta.url),
        'utf8',
      );
      for (const forbidden of [
        'console.log',
        'console.warn',
        'console.error',
        'console.info',
        'console.debug',
        'logger.',
      ])
        expect(
          source.includes(forbidden),
          `${file} must not contain ${forbidden}`,
        ).toBe(false);
    });
  }
});
