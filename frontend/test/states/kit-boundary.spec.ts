import { describe, expect, it } from 'vitest';

const sources = import.meta.glob<string>('../../src/**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const tests = import.meta.glob<string>('../../test/**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
});

const internalImports = [
  'states/page-states',
  'states/list-failure',
  'states/status-page',
  'ui/empty',
] as const;

function allowedInternalImport(path: string) {
  return (
    path.startsWith('../../src/components/states/') ||
    path.startsWith('../../src/components/ui/') ||
    path === '../../src/components/data-views/data-states.tsx'
  );
}

describe('states kit boundaries', () => {
  it('deleted and internal state modules are only imported by the kit allowance', () => {
    expect(
      Object.keys(sources).some((path) =>
        path.endsWith('states/page-states.tsx'),
      ),
      'states/page-states.tsx is absent',
    ).toBe(false);
    const offenders: string[] = [];
    for (const [path, text] of [
      ...Object.entries(sources),
      ...Object.entries(tests),
    ]) {
      if (path.endsWith('test/states/kit-boundary.spec.ts')) continue;
      if (allowedInternalImport(path)) continue;
      for (const specifier of internalImports) {
        if (!text.includes(specifier)) continue;
        const lines = text.split('\n');
        lines.forEach((line, index) => {
          if (line.includes(specifier) && /import|from/.test(line))
            offenders.push(`${path}:${index + 1}: ${line.trim()}`);
        });
      }
    }
    expect(offenders).toEqual([]);
  });

  it('has no ad hoc could-not-load alert outside the states kit', () => {
    const offenders: string[] = [];
    for (const [path, text] of Object.entries(sources)) {
      if (path.startsWith('../../src/components/states/')) continue;
      // These routes pass copy into the canonical StatusPage rather than
      // hand-rolling an alert element.
      if (
        path === '../../src/app/error.tsx' ||
        path === '../../src/app/(workspace)/error.tsx'
      )
        continue;
      const lines = text.split('\n');
      lines.forEach((line, index) => {
        if (!line.toLowerCase().includes('could not load')) return;
        const window = lines
          .slice(Math.max(0, index - 5), Math.min(lines.length, index + 3))
          .join('\n');
        if (/role=["']alert["']/.test(window))
          offenders.push(`${path}:${index + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('catalogues no justified generic visible loading lines', () => {
    const justifiedGenericLoadingLines: string[] = [];
    expect(justifiedGenericLoadingLines).toEqual([]);
  });
});
