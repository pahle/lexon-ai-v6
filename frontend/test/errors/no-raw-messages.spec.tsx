import { describe, expect, it } from 'vitest';

const sources = import.meta.glob('../../src/{components,app}/**/*.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/**
 * Finds direct JSX rendering of exception text. React-hook-form validation
 * messages are schema-owned copy, not exception text; the validation primitive
 * itself is the other intentional validation-only home.
 */
function rawMessageRenders(source: string): number {
  const validationCopy =
    source.includes("from 'react-hook-form'") ||
    source.includes('function FieldError');
  if (validationCopy) return 0;
  const matches = source.matchAll(
    /\{\s*(?:error|err|cause)(?:\?\.)?\.message\s*\}/g,
  );
  return [...matches].length;
}

describe('raw exception message guard', () => {
  it('detects a planted raw render without an allowlist', () => {
    expect(
      rawMessageRenders(
        'export function Bad({ error }: { error: Error }) { return <p>{error.message}</p>; }',
      ),
    ).toBe(1);
  });

  it('components and app routes never render error.message, err.message, or cause.message', () => {
    const offenders = Object.entries(sources).flatMap(([path, source]) => {
      const count = rawMessageRenders(source);
      return count ? [`${path}: ${count} raw message render(s)`] : [];
    });
    expect(offenders).toEqual([]);
  });
});
