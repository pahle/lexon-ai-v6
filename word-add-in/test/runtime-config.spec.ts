import { describe, expect, it } from 'vitest';
import { addinRuntimeConfigSchema } from '@lexon/contracts';
import {
  parseRuntimeConfig,
  runtimeConfigUrl,
} from '../src/config/runtime-config';

describe('add-in runtime-config contract', () => {
  it('accepts an exact HTTPS web origin without a path', () => {
    const parsed = addinRuntimeConfigSchema.parse({
      webOrigin: 'https://app.lexon.example',
    });
    expect(parsed.webOrigin).toBe('https://app.lexon.example');
  });

  it.each([
    ['non-HTTPS', { webOrigin: 'http://app.lexon.example' }],
    ['unresolved placeholder', { webOrigin: '{{LEXON_APP_ORIGIN}}' }],
    ['extra URL path', { webOrigin: 'https://app.lexon.example/api' }],
    ['trailing slash path', { webOrigin: 'https://app.lexon.example/' }],
    ['query string', { webOrigin: 'https://app.lexon.example/?x=1' }],
    ['malformed', { webOrigin: 'not a url' }],
    ['missing key', {}],
    ['extra keys', { webOrigin: 'https://app.lexon.example', secret: 'x' }],
  ])('rejects %s', (_label, value) => {
    expect(addinRuntimeConfigSchema.safeParse(value).success).toBe(false);
  });

  it('parseRuntimeConfig fails closed on invalid JSON shapes', () => {
    expect(() => parseRuntimeConfig(null)).toThrow(/runtime-config/);
    expect(() =>
      parseRuntimeConfig({ webOrigin: 'https://app.lexon.example' }),
    ).not.toThrow();
  });

  it('derives the runtime-config URL from the add-in own origin', () => {
    expect(runtimeConfigUrl('https://addin.lexon.example')).toBe(
      'https://addin.lexon.example/runtime-config.json',
    );
  });
});
