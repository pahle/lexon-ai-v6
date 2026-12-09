import { expect, it } from 'vitest';
import { loadRetrievalDataset } from '../src/retrieval-dataset.js';

it('loads the authored bilingual dataset, resolves fixture chunks, and enforces label integrity', () => {
  const dataset = loadRetrievalDataset();
  expect(dataset.id).toBe('f8-retrieval-bilingual-v1');
  expect(dataset.chunks.length).toBeGreaterThanOrEqual(40);
  expect(dataset.queries.length).toBeGreaterThanOrEqual(40);
  expect(new Set(dataset.chunks.map((chunk) => chunk.key)).size).toBe(
    dataset.chunks.length,
  );
  expect(new Set(dataset.queries.map((query) => query.id)).size).toBe(
    dataset.queries.length,
  );
  expect(dataset.chunks.some((chunk) => chunk.source === 'fixture')).toBe(true);
  expect(dataset.chunks.every((chunk) => chunk.text.length > 80)).toBe(true);
  expect(
    dataset.queries.filter((query) => query.language === 'id').length,
  ).toBeGreaterThanOrEqual(20);
  expect(
    dataset.queries.filter((query) => query.language === 'en').length,
  ).toBeGreaterThanOrEqual(15);
  for (const family of [
    'abbreviation',
    'abbreviation-expansion',
    'multi-token-abbreviation',
    'article-citation',
    'numeric-token-heavy',
    'natural-language',
  ]) {
    expect(
      dataset.queries.some((query) => query.family === family),
      `family ${family}`,
    ).toBe(true);
  }
  const keys = new Set(dataset.chunks.map((chunk) => chunk.key));
  for (const query of dataset.queries) {
    expect(query.rationale.length, `${query.id} rationale`).toBeGreaterThan(20);
    for (const key of query.relevant)
      expect(keys.has(key), `${query.id} unknown relevant ${key}`).toBe(true);
  }
});
