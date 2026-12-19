import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { ERROR_CODE_REGISTRY, GENERIC_ERROR_CODES } from '@lexon/contracts';

const sourceRoot = fileURLToPath(new URL('../../src/', import.meta.url));

function sourceFiles(directory: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (
      entry.isFile() &&
      entry.name.endsWith('.ts') &&
      !entry.name.endsWith('.spec.ts')
    )
      out.push(path);
  }
  return out.sort();
}

function stringLiterals(expression: ts.Expression): string[] {
  if (
    ts.isStringLiteral(expression) ||
    ts.isNoSubstitutionTemplateLiteral(expression)
  )
    return [expression.text];
  if (ts.isParenthesizedExpression(expression))
    return stringLiterals(expression.expression);
  if (ts.isConditionalExpression(expression))
    return [
      ...stringLiterals(expression.whenTrue),
      ...stringLiterals(expression.whenFalse),
    ];
  if (
    ts.isAsExpression(expression) ||
    ts.isTypeAssertionExpression(expression) ||
    ts.isSatisfiesExpression(expression)
  )
    return stringLiterals(expression.expression);
  return [];
}

function constructorName(expression: ts.Expression): string {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return '';
}

type Occurrence = { code: string; file: string; line: number };

function emittedCodes(path: string): Occurrence[] {
  const text = readFileSync(path, 'utf8');
  const source = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.ES2023,
    true,
    ts.ScriptKind.TS,
  );
  const occurrences: Occurrence[] = [];
  const add = (code: string, node: ts.Node) => {
    const line =
      source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    occurrences.push({
      code,
      file: relative(sourceRoot, path),
      line,
    });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isNewExpression(node)) {
      const name = constructorName(node.expression);
      const first = node.arguments?.[0];
      if ((name === 'IdentityError' || name === 'ChatApiError') && first)
        for (const code of stringLiterals(first)) add(code, first);
    }
    if (
      ts.isPropertyAssignment(node) &&
      ((ts.isIdentifier(node.name) && node.name.text === 'code') ||
        (ts.isStringLiteral(node.name) && node.name.text === 'code'))
    )
      for (const code of stringLiterals(node.initializer))
        add(code, node.initializer);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return occurrences;
}

const INTERNAL_CLASSIFICATIONS = [
  {
    code: 'custom',
    files: [
      'infrastructure/ai/model-allowlist.ts',
      'modules/audit/audit-event.ts',
      'modules/documents/retrieval/document-retrieval.service.ts',
    ],
    reason:
      'internal evaluation/audit/model classification; never serialized as an HTTP error.code',
  },
] as const;

const TUNNEL_REASON =
  'telemetry-tunnel machine rejection consumed by the telemetry client only, never a product error envelope';

function isRegistered(code: string): boolean {
  return Object.prototype.hasOwnProperty.call(ERROR_CODE_REGISTRY, code);
}

function allowlistedInternal(occurrence: Occurrence): string | null {
  if (
    occurrence.code.startsWith('TUNNEL_') &&
    occurrence.file === 'infrastructure/telemetry/sentry-tunnel.middleware.ts'
  )
    return TUNNEL_REASON;
  const entry = INTERNAL_CLASSIFICATIONS.find(
    (candidate) =>
      candidate.code === occurrence.code &&
      (candidate.files as readonly string[]).includes(occurrence.file),
  );
  return entry?.reason ?? null;
}

describe('backend emitted error-code registry coverage', () => {
  it('registers every user-facing emitted code, allows status-derived generics, and requires reasons for internal codes', () => {
    const occurrences = sourceFiles(sourceRoot).flatMap(emittedCodes);
    const unregistered: string[] = [];
    const generic = new Set<string>(GENERIC_ERROR_CODES);
    for (const occurrence of occurrences) {
      if (isRegistered(occurrence.code) || generic.has(occurrence.code))
        continue;
      if (allowlistedInternal(occurrence)) continue;
      unregistered.push(
        `${occurrence.code} at ${occurrence.file}:${occurrence.line}`,
      );
    }
    expect(unregistered).toEqual([]);
  });

  it('keeps every internal-code exclusion explicit and currently used', () => {
    const occurrences = sourceFiles(sourceRoot).flatMap(emittedCodes);
    for (const entry of INTERNAL_CLASSIFICATIONS) {
      expect(entry.reason.length).toBeGreaterThan(20);
      for (const file of entry.files)
        expect(
          occurrences.some(
            (occurrence) =>
              occurrence.code === entry.code && occurrence.file === file,
          ),
          `${entry.code} in ${file} is no longer emitted; remove the stale exclusion`,
        ).toBe(true);
    }
    expect(TUNNEL_REASON.length).toBeGreaterThan(20);
    for (const occurrence of occurrences.filter((item) =>
      item.code.startsWith('TUNNEL_'),
    ))
      expect(allowlistedInternal(occurrence)).toBe(TUNNEL_REASON);
  });
});
