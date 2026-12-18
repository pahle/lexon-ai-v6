import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
  join(import.meta.dirname, '../public/taskpane.css'),
  'utf8',
);

describe('production task-pane token CSS', () => {
  it('contains no ad hoc hex colors outside the design-token declarations', () => {
    const boundary = /\n\*\s*\{[^}]*box-sizing/.exec(css);
    expect(boundary).toBeTruthy();
    const componentCss = css.slice(boundary?.index ?? css.length);
    expect(componentCss.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
  });

  it('uses the production full-height pane rather than prototype picker framing', () => {
    expect(css).toMatch(/height:\s*100vh/);
    expect(css).not.toContain('.picker');
  });

  it('loads the Lexon font families used by the approved prototype', () => {
    for (const family of ['Lexon Inter', 'Lexon Garamond', 'Lexon Bonum'])
      expect(css).toContain(family);
    expect(css).toContain('fonts/Inter-latin-wght.woff2');
    expect(css).toContain('fonts/EBGaramond-latin-wght.woff2');
    expect(css).toContain('fonts/TeXGyreBonum-Regular-latin.woff2');
  });
});
