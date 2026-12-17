import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// F19 task 5 static scan proofs: emitted add-in pages carry no inline
// application script, no ticket extraction logic, and tickets never appear in
// URLs or markup. Scanning the committed public/ sources plus the built dist/
// output when present guards both sides of the pipeline.

const publicDir = join(__dirname, '..', 'public');
const distDir = join(__dirname, '..', 'dist');

function scan(dir: string): { file: string; content: string }[] {
  try {
    return readdirSync(dir)
      .filter((name) => name.endsWith('.html'))
      .map((name) => ({
        file: `${dir}/${name}`,
        content: readFileSync(join(dir, name), 'utf8'),
      }));
  } catch {
    return [];
  }
}

for (const [label, pages] of [
  ['public', scan(publicDir)],
  ['dist', scan(distDir)],
] as const) {
  describe(`add-in ${label} shell scan`, () => {
    it('contains no inline application script', () => {
      expect(pages.length).toBeGreaterThan(0);
      for (const page of pages) {
        // External script tags are required; inline script bodies are forbidden.
        const inlineScripts = page.content.match(
          /<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/gi,
        );
        expect(inlineScripts, `${page.file} carries inline script`).toBeNull();
      }
    });

    it('contains no ticket extraction or URL credential logic', () => {
      for (const page of pages) {
        expect(page.content).not.toMatch(/ticket\s*=/i);
        expect(page.content).not.toMatch(/URLSearchParams[^)]*ticket/i);
      }
    });
  });
}

describe('dialog-callback shell composition', () => {
  it('references only its own dedicated bundle, never the application bundle', () => {
    const shell = readFileSync(join(publicDir, 'dialog-callback.html'), 'utf8');
    expect(shell).toContain('dialog-callback.js');
    expect(shell).not.toContain('taskpane.js');
    // Office.js is not needed for a redirect shell — the less surface the better.
    expect(shell).not.toContain('office.js');
  });
});
