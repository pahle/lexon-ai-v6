import ts from 'typescript';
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
function isValidationCopy(source: string, index: number): boolean {
  const fieldErrorStart = source.indexOf('function FieldError');
  if (fieldErrorStart >= 0 && index > fieldErrorStart) {
    const exportStart = source.indexOf('\nexport {', fieldErrorStart);
    if (exportStart === -1 || index < exportStart) return true;
  }
  const functionStart = source.lastIndexOf('function ', index);
  const context = source.slice(functionStart === -1 ? 0 : functionStart, index);
  return (
    source.includes("from 'react-hook-form'") &&
    /error\?:\s*FormError\b/.test(context)
  );
}

function inJsxExpression(node: ts.Node): boolean {
  let current: ts.Node | undefined = node.parent;
  while (current) {
    if (ts.isJsxExpression(current)) return true;
    if (ts.isSourceFile(current)) return false;
    current = current.parent;
  }
  return false;
}

function rawMessageRenders(source: string): number {
  const parsed = ts.createSourceFile(
    'scan.tsx',
    source,
    ts.ScriptTarget.ES2023,
    true,
    ts.ScriptKind.TSX,
  );
  let count = 0;
  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === 'message' &&
      ts.isIdentifier(node.expression) &&
      ['error', 'err', 'cause'].includes(node.expression.text) &&
      inJsxExpression(node) &&
      !isValidationCopy(source, node.getStart(parsed))
    )
      count += 1;
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  return count;
}

describe('raw exception message guard', () => {
  it('detects a planted raw render without an allowlist', () => {
    expect(
      rawMessageRenders(
        'export function Bad({ error }: { error: Error }) { return <p>{error.message}</p>; }',
      ),
    ).toBe(1);
  });

  it('still catches raw exception renders in files that also use form validation', () => {
    expect(
      rawMessageRenders(
        "import type { FieldError } from 'react-hook-form'; export function Bad({ error }: { error: Error }) { return <p>{error.message}</p>; }",
      ),
    ).toBe(1);
  });

  it('detects raw exception text nested inside conditional JSX', () => {
    expect(
      rawMessageRenders(
        'export function Bad({ error, bad }: { error: Error; bad: boolean }) { return <p>{bad && error.message}</p>; }',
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
