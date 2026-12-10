import { readFileSync } from 'node:fs';

export interface RetrievalDatasetChunk {
  readonly key: string;
  readonly language: 'eng' | 'ind';
  readonly source: 'authored' | 'fixture';
  readonly topic: string;
  readonly text: string;
}

export interface RetrievalDatasetQuery {
  readonly id: string;
  readonly language: 'en' | 'id';
  readonly family: string;
  readonly query: string;
  readonly relevant: readonly string[];
  readonly rationale: string;
}

export interface RetrievalDataset {
  readonly id: string;
  readonly description: string;
  readonly judgingMethodology: string;
  readonly controlledComparisonRule: string;
  readonly chunks: readonly RetrievalDatasetChunk[];
  readonly queries: readonly RetrievalDatasetQuery[];
}

function fail(message: string): never {
  throw new Error(`Invalid F8 retrieval dataset: ${message}`);
}

function objectAt(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    fail(`${path} must be an object`);
  return value as Record<string, unknown>;
}

function stringAt(
  object: Record<string, unknown>,
  key: string,
  path: string,
): string {
  const value = object[key];
  if (typeof value !== 'string' || value.length === 0)
    fail(`${path}.${key} must be a non-empty string`);
  return value;
}

function integerAt(
  object: Record<string, unknown>,
  key: string,
  path: string,
  fallback?: number,
): number {
  const value = object[key] ?? fallback;
  if (!Number.isSafeInteger(value) || (value as number) < 0)
    fail(`${path}.${key} must be a non-negative integer`);
  return value as number;
}

/** Loads and validates the checked-in F8 retrieval dataset. Fixture chunks
 * deliberately reference the existing OCR fixture corpus instead of copying
 * it, so the benchmark exercises the fixture corpus while keeping authored
 * legal fragments as the judgement targets. */
export function loadRetrievalDataset(
  datasetUrl = new URL('../retrieval/retrieval-corpus.json', import.meta.url),
): RetrievalDataset {
  const raw = objectAt(JSON.parse(readFileSync(datasetUrl, 'utf8')), 'root');
  if (raw.schemaVersion !== 1) fail('schemaVersion must be 1');
  if (!Array.isArray(raw.chunks)) fail('chunks must be an array');
  if (!Array.isArray(raw.queries)) fail('queries must be an array');

  const chunks: RetrievalDatasetChunk[] = raw.chunks.map((value, index) => {
    const path = `chunks[${index}]`;
    const item = objectAt(value, path);
    const key = stringAt(item, 'key', path);
    const language = stringAt(item, 'language', path);
    if (language !== 'eng' && language !== 'ind')
      fail(`${path}.language must be eng or ind`);
    const source = stringAt(item, 'source', path);
    if (source !== 'authored' && source !== 'fixture')
      fail(`${path}.source must be authored or fixture`);
    let text: string;
    if (source === 'authored') {
      text = stringAt(item, 'text', path);
    } else {
      const fixturePath = stringAt(item, 'fixturePath', path);
      if (fixturePath.includes('..'))
        fail(`${path}.fixturePath must stay inside evals`);
      const start = integerAt(item, 'fixtureStart', path, 0);
      const length = integerAt(item, 'fixtureLength', path, 0);
      if (length === 0) fail(`${path}.fixtureLength must be positive`);
      const fixtureText = readFileSync(
        new URL(`../${fixturePath}`, import.meta.url),
        'utf8',
      );
      text = fixtureText.slice(start, start + length);
    }
    if (text.length < 80) fail(`${path} resolved text is too short`);
    return {
      key,
      language,
      source,
      topic: stringAt(item, 'topic', path),
      text,
    };
  });

  const chunkKeys = new Set<string>();
  for (const chunk of chunks) {
    if (chunkKeys.has(chunk.key)) fail(`duplicate chunk key ${chunk.key}`);
    chunkKeys.add(chunk.key);
  }

  const queries: RetrievalDatasetQuery[] = raw.queries.map((value, index) => {
    const path = `queries[${index}]`;
    const item = objectAt(value, path);
    const language = stringAt(item, 'language', path);
    if (language !== 'en' && language !== 'id')
      fail(`${path}.language must be en or id`);
    if (!Array.isArray(item.relevant))
      fail(`${path}.relevant must be an array`);
    const relevant = item.relevant.map((key, keyIndex) => {
      if (typeof key !== 'string' || key.length === 0)
        fail(`${path}.relevant[${keyIndex}] must be a non-empty string`);
      if (!chunkKeys.has(key))
        fail(`${path}.relevant[${keyIndex}] references an unknown chunk`);
      return key;
    });
    if (new Set(relevant).size !== relevant.length)
      fail(`${path}.relevant contains duplicates`);
    return {
      id: stringAt(item, 'id', path),
      language,
      family: stringAt(item, 'family', path),
      query: stringAt(item, 'query', path),
      relevant,
      rationale: stringAt(item, 'rationale', path),
    };
  });
  const queryIds = new Set<string>();
  for (const query of queries) {
    if (queryIds.has(query.id)) fail(`duplicate query id ${query.id}`);
    queryIds.add(query.id);
  }
  if (chunks.length < 40) fail('at least 40 chunks are required');
  if (queries.filter((query) => query.relevant.length > 0).length < 40)
    fail('at least 40 labelled non-control queries are required');

  return {
    id: stringAt(raw, 'id', 'root'),
    description: stringAt(raw, 'description', 'root'),
    judgingMethodology: stringAt(raw, 'judgingMethodology', 'root'),
    controlledComparisonRule: stringAt(raw, 'controlledComparisonRule', 'root'),
    chunks,
    queries,
  };
}
