import { LEGAL_ABBREVIATIONS } from './legal-abbreviations.generated.js';

/** F8 S1 caps query-time widening. The table is small, but an adversarial
 * query can name every entry; rewriting all of them would multiply tsquery
 * size and planning cost for no retrieval benefit. Earliest occurrences win
 * so the cap is deterministic. */
export const RETRIEVAL_EXPANSION_GROUP_LIMIT = 4;

export type LegalTsqueryNode =
  | { readonly type: 'leaf'; readonly text: string }
  | {
      readonly type: 'and' | 'or';
      readonly children: readonly LegalTsqueryNode[];
    }
  | { readonly type: 'not'; readonly child: LegalTsqueryNode };

export interface LegalQueryExpansionInterpretation {
  /** The query surface as the searcher wrote it, normalized only for display. */
  readonly source: string;
  /** Canonical abbreviation from the generated legal table. */
  readonly abbreviation: string;
  /** Canonical full form from the generated legal table. */
  readonly expansion: string;
}

export interface LegalQueryInterpretation {
  readonly keywordCount: number;
  readonly articleReferenceCount: number;
  readonly expansions: LegalQueryExpansionInterpretation[];
  readonly truncatedExpansions: number;
}

export interface ExpandedLegalQuery {
  readonly source: string;
  readonly root: LegalTsqueryNode | null;
  readonly expansionCount: number;
  readonly truncatedExpansions: number;
  readonly interpretation: LegalQueryInterpretation;
}

export interface CompiledTsqueryExpression {
  readonly sql: string;
  readonly params: readonly string[];
  readonly nextParamIndex: number;
}

interface ScanToken {
  readonly kind: 'word' | 'phrase';
  readonly text: string;
  readonly negations: number;
}

type StreamItem =
  | ScanToken
  | {
      readonly kind: 'or';
    }
  | {
      readonly kind: 'expansion';
      readonly abbreviationLower: string;
      readonly expansion: string;
      readonly negations: number;
    };

function isWhitespace(codePoint: string): boolean {
  return /\s/u.test(codePoint);
}

/** Scans the small websearch surface that matters structurally: quoted
 * phrases, standalone case-insensitive OR, and leading-dash negation.
 * Parentheses are separators because PostgreSQL's websearch parser treats
 * them as ignored punctuation rather than grouping operators — relying on
 * them in a rewritten string would silently change Boolean semantics. */
function scanWebsearchTokens(input: string): ScanToken[] {
  const tokens: ScanToken[] = [];
  let index = 0;
  while (index < input.length) {
    while (index < input.length && isWhitespace(input[index]!)) index += 1;
    if (index >= input.length) break;
    let negations = 0;
    while (input[index] === '-') {
      negations += 1;
      index += 1;
      // PostgreSQL websearch treats a dash separated by whitespace as the
      // same negation operator as an attached dash (for example `x - y`).
      while (index < input.length && isWhitespace(input[index]!)) index += 1;
    }
    if (index >= input.length) break;
    if (input[index] === '"') {
      const start = index;
      index += 1;
      while (index < input.length && input[index] !== '"') index += 1;
      if (index < input.length) index += 1;
      tokens.push({
        kind: 'phrase',
        text: input.slice(start, index),
        negations,
      });
      continue;
    }
    const start = index;
    while (
      index < input.length &&
      !isWhitespace(input[index]!) &&
      input[index] !== '(' &&
      input[index] !== ')' &&
      input[index] !== '"'
    )
      index += 1;
    if (index === start) {
      // Ignored punctuation (notably parentheses) does not form a token, but
      // it does terminate adjacency just as PostgreSQL's parser ignores it.
      index += 1;
      continue;
    }
    const raw = input.slice(start, index);
    tokens.push({ kind: 'word', text: raw, negations });
  }
  return tokens;
}

function stripEdgePunctuation(text: string): string {
  return text.replace(
    /^[\p{Punctuation}\p{Symbol}]+|[\p{Punctuation}\p{Symbol}]+$/gu,
    '',
  );
}

function normalizeWord(text: string): string {
  return stripEdgePunctuation(text).toLocaleLowerCase('en-US');
}

function normalizePhrase(text: string): string {
  const unquoted = text.startsWith('"') ? text.slice(1) : text;
  const withoutClosing = unquoted.endsWith('"')
    ? unquoted.slice(0, -1)
    : unquoted;
  return withoutClosing.trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en-US');
}

function displayTokenText(token: ScanToken): string {
  if (token.kind === 'phrase') {
    const unquoted = token.text.startsWith('"')
      ? token.text.slice(1)
      : token.text;
    const withoutClosing = unquoted.endsWith('"')
      ? unquoted.slice(0, -1)
      : unquoted;
    return withoutClosing.trim().replace(/\s+/gu, ' ');
  }
  return stripEdgePunctuation(token.text);
}

function displaySource(
  tokens: readonly ScanToken[],
  start: number,
  length: number,
): string {
  return tokens
    .slice(start, start + length)
    .map((token) => displayTokenText(token))
    .filter((text) => text.length > 0)
    .join(' ');
}

const ARTICLE_REFERENCE_LEADERS = new Set([
  'pasal',
  'ayat',
  'article',
  'art',
  'section',
  'sec',
  'clause',
]);

function normalizedTokenText(token: ScanToken): string {
  return token.kind === 'phrase'
    ? normalizePhrase(token.text)
    : normalizeWord(token.text);
}

/** Article-shaped pairs (`Pasal 12`, `article 3`, `ayat (1)`-style numeric
 * references) are one legal citation unit for the activity row, not two
 * independent keywords. The pair test deliberately does not change the
 * Boolean stream — it only classifies the same tokens for display. */
function isArticleReferenceAt(
  tokens: readonly ScanToken[],
  index: number,
): boolean {
  const first = tokens[index];
  const second = tokens[index + 1];
  if (!first || !second || first.kind !== 'word') return false;
  if (!ARTICLE_REFERENCE_LEADERS.has(normalizedTokenText(first))) return false;
  return /[0-9]/u.test(normalizedTokenText(second));
}

const entriesByLongestExpansion = [...LEGAL_ABBREVIATIONS].sort(
  (left, right) => right.expansionTokens.length - left.expansionTokens.length,
);

function expansionMatchLength(
  tokens: readonly ScanToken[],
  start: number,
): { entry: (typeof LEGAL_ABBREVIATIONS)[number]; length: number } | null {
  const first = tokens[start];
  if (!first) return null;
  if (first.kind === 'phrase') {
    const exact = normalizePhrase(first.text);
    for (const entry of entriesByLongestExpansion) {
      if (
        exact === entry.expansion.toLocaleLowerCase('en-US') ||
        exact === entry.abbreviationLower
      )
        return { entry, length: 1 };
    }
    return null;
  }
  const normalizedFirst = normalizeWord(first.text);
  for (const entry of entriesByLongestExpansion) {
    if (normalizedFirst === entry.abbreviationLower)
      return { entry, length: 1 };
    if (
      entry.expansionTokens.length === 1 &&
      normalizedFirst === entry.expansionTokens[0]
    )
      return { entry, length: 1 };
    if (entry.expansionTokens.length === 1) continue;
    if (normalizedFirst !== entry.expansionTokens[0]) continue;
    let matches = true;
    for (let offset = 1; offset < entry.expansionTokens.length; offset += 1) {
      const token = tokens[start + offset];
      if (
        !token ||
        token.kind !== 'word' ||
        token.negations !== 0 ||
        normalizeWord(token.text) !== entry.expansionTokens[offset]
      ) {
        matches = false;
        break;
      }
    }
    if (matches) return { entry, length: entry.expansionTokens.length };
  }
  return null;
}

function leaf(text: string): LegalTsqueryNode {
  return { type: 'leaf', text };
}
function expansionGroup(item: {
  abbreviationLower: string;
  expansion: string;
}): LegalTsqueryNode {
  return {
    type: 'or',
    children: [leaf(item.abbreviationLower), leaf(`"${item.expansion}"`)],
  };
}
function negate(node: LegalTsqueryNode, count: number): LegalTsqueryNode {
  let result = node;
  for (let index = 0; index < count; index += 1)
    result = { type: 'not', child: result };
  return result;
}
function combineAnd(
  children: readonly LegalTsqueryNode[],
): LegalTsqueryNode | null {
  if (children.length === 0) return null;
  if (children.length === 1) return children[0]!;
  return { type: 'and', children };
}
function combineOr(
  children: readonly LegalTsqueryNode[],
): LegalTsqueryNode | null {
  if (children.length === 0) return null;
  if (children.length === 1) return children[0]!;
  return { type: 'or', children };
}

function parseStream(items: readonly StreamItem[]): LegalTsqueryNode | null {
  const sequences: LegalTsqueryNode[] = [];
  let current: LegalTsqueryNode[] = [];
  const flush = () => {
    const sequence = combineAnd(current);
    if (sequence) sequences.push(sequence);
    current = [];
  };
  for (const item of items) {
    if (item.kind === 'or') {
      flush();
      continue;
    }
    if (item.kind === 'expansion') {
      current.push(negate(expansionGroup(item), item.negations));
      continue;
    }
    if (item.text.length > 0)
      current.push(negate(leaf(item.text), item.negations));
  }
  flush();
  return combineOr(sequences);
}

/** Rewrites legal abbreviations bidirectionally as data, not as a patched
 * websearch string. PostgreSQL 17 websearch syntax has no parentheses, so a
 * textual `(abbrev OR expansion)` rewrite cannot preserve grouping; this
 * layer instead returns a Boolean tree whose leaves are independently
 * parameterized `websearch_to_tsquery` inputs and whose operators are emitted
 * only by trusted SQL generation. */
export function expandLegalRetrievalQuery(
  input: string,
  maxExpansionGroups = RETRIEVAL_EXPANSION_GROUP_LIMIT,
): ExpandedLegalQuery {
  if (
    !Number.isSafeInteger(maxExpansionGroups) ||
    maxExpansionGroups < 0 ||
    maxExpansionGroups > LEGAL_ABBREVIATIONS.length
  )
    throw new Error('Invalid retrieval expansion group limit');
  if (input.trim().length === 0)
    return {
      source: input,
      root: null,
      expansionCount: 0,
      truncatedExpansions: 0,
      interpretation: {
        keywordCount: 0,
        articleReferenceCount: 0,
        expansions: [],
        truncatedExpansions: 0,
      },
    };
  const tokens = scanWebsearchTokens(input);
  const items: StreamItem[] = [];
  const expansionInterpretations: LegalQueryExpansionInterpretation[] = [];
  let keywordCount = 0;
  let articleReferenceCount = 0;
  let expansionCount = 0;
  let truncatedExpansions = 0;
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index]!;
    if (
      token.kind === 'word' &&
      token.negations === 0 &&
      token.text.toLocaleLowerCase('en-US') === 'or'
    ) {
      items.push({ kind: 'or' });
      index += 1;
      continue;
    }
    const match = expansionMatchLength(tokens, index);
    if (match) {
      keywordCount += 1;
      if (expansionCount < maxExpansionGroups) {
        items.push({
          kind: 'expansion',
          abbreviationLower: match.entry.abbreviationLower,
          expansion: match.entry.expansion,
          negations: token.negations,
        });
        expansionInterpretations.push({
          source: displaySource(tokens, index, match.length),
          abbreviation: match.entry.abbreviation,
          expansion: match.entry.expansion,
        });
        expansionCount += 1;
      } else {
        truncatedExpansions += 1;
        for (let offset = 0; offset < match.length; offset += 1)
          items.push(tokens[index + offset]!);
      }
      index += match.length;
      continue;
    }
    if (isArticleReferenceAt(tokens, index)) {
      articleReferenceCount += 1;
      items.push(token, tokens[index + 1]!);
      index += 2;
      continue;
    }
    items.push(token);
    if (normalizedTokenText(token).length > 0) keywordCount += 1;
    index += 1;
  }
  const interpretation: LegalQueryInterpretation = {
    keywordCount,
    articleReferenceCount,
    expansions: expansionInterpretations,
    truncatedExpansions,
  };
  if (expansionCount === 0)
    return {
      source: input,
      root: leaf(input),
      expansionCount,
      truncatedExpansions,
      interpretation,
    };
  return {
    source: input,
    root: parseStream(items),
    expansionCount,
    truncatedExpansions,
    interpretation,
  };
}

function compileNode(
  node: LegalTsqueryNode,
  configSqlLiteral: string,
  state: { nextParamIndex: number; params: string[] },
): string {
  if (node.type === 'leaf') {
    const parameter = state.nextParamIndex;
    state.nextParamIndex += 1;
    state.params.push(node.text);
    return `websearch_to_tsquery('${configSqlLiteral}', $${parameter})`;
  }
  if (node.type === 'not')
    return `(!!${compileNode(node.child, configSqlLiteral, state)})`;
  const operator = node.type === 'and' ? '&&' : '||';
  const parts = node.children.map((child) =>
    compileNode(child, configSqlLiteral, state),
  );
  if (parts.length === 1) return parts[0]!;
  return `(${parts.join(` ${operator} `)})`;
}

/** Compiles the structured query into SQL tsquery operators. Only the fixed
 * operator skeleton enters SQL text; every user-derived leaf is a positional
 * parameter, so user input cannot inject tsquery operators beyond the leaf
 * semantics PostgreSQL itself implements. */
export function compileTsqueryExpression(
  root: LegalTsqueryNode | null,
  configSqlLiteral: string,
  firstParamIndex: number,
): CompiledTsqueryExpression {
  if (!root)
    return {
      sql: 'NULL::tsquery',
      params: [],
      nextParamIndex: firstParamIndex,
    };
  const state = { nextParamIndex: firstParamIndex, params: [] as string[] };
  const sql = compileNode(root, configSqlLiteral, state);
  return {
    sql,
    params: state.params,
    nextParamIndex: state.nextParamIndex,
  };
}
