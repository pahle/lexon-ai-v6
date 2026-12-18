import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const html = readFileSync(
  join(import.meta.dirname, '../public/taskpane.html'),
  'utf8',
);
const bootstrap = readFileSync(
  join(import.meta.dirname, '../public/bootstrap.js'),
  'utf8',
);

describe('two-stage legacy-tolerant runtime bootstrap', () => {
  it('loads the external bootstrap instead of the modern bundle directly', () => {
    expect(html).toContain('src="bootstrap.js"');
    expect(html).not.toContain('src="taskpane.js"');
    expect(html).not.toMatch(/<script(?![^>]*src=)/i);
  });

  it('feature-detects modern streaming, crypto, storage, and dialog origin support before loading React', () => {
    for (const token of [
      'ReadableStream',
      'AbortController',
      'crypto',
      'getRandomValues',
      'sessionStorage',
      'DialogApi',
      'WordApi',
    ])
      expect(bootstrap).toContain(token);
    expect(bootstrap).toContain('taskpane.js');
    expect(bootstrap).toContain('unsupported');
  });

  it('stays within ES5 catch syntax so legacy runtimes reach the fail-closed panel', () => {
    expect(bootstrap).not.toMatch(/catch\s*\{/);
    expect(bootstrap).toMatch(/catch\s*\(/);
  });

  it('contains no inline event handlers, eval, or credential-shaped query extraction', () => {
    expect(bootstrap).not.toMatch(
      /eval\s*\(|new Function|onerror\s*=|onclick\s*=/,
    );
    expect(bootstrap).not.toMatch(/access_token|bearerToken|refreshToken/);
  });
});
