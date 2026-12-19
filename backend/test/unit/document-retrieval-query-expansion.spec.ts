import { describe, expect, it } from 'vitest';
import {
  compileTsqueryExpression,
  expandLegalRetrievalQuery,
  RETRIEVAL_EXPANSION_GROUP_LIMIT,
  type LegalTsqueryNode,
} from '../../src/modules/documents/retrieval/query-expansion.js';

function leaf(text: string): LegalTsqueryNode {
  return { type: 'leaf', text };
}
function and(...children: LegalTsqueryNode[]): LegalTsqueryNode {
  return { type: 'and', children };
}
function or(...children: LegalTsqueryNode[]): LegalTsqueryNode {
  return { type: 'or', children };
}
function not(child: LegalTsqueryNode): LegalTsqueryNode {
  return { type: 'not', child };
}
function group(abbreviation: string, expansion: string): LegalTsqueryNode {
  return or(leaf(abbreviation), leaf(`"${expansion}"`));
}

describe('expandLegalRetrievalQuery', () => {
  it('constructs unquoted multi-term queries as any-term Boolean trees', () => {
    const expanded = expandLegalRetrievalQuery(
      'termination OR "gross negligence" -fraud',
    );
    expect(expanded.expansionCount).toBe(0);
    expect(expanded.truncatedExpansions).toBe(0);
    expect(expanded.root).toEqual(
      and(
        or(leaf('termination'), leaf('"gross negligence"')),
        not(leaf('fraud')),
      ),
    );
  });

  it('expands an abbreviation into a canonical bidirectional OR group inside the deliberate any-term sequence', () => {
    const expanded = expandLegalRetrievalQuery('UU No. 13 Tahun 2003');
    expect(expanded.expansionCount).toBe(1);
    expect(expanded.root).toEqual(
      or(
        group('uu', 'undang-undang'),
        leaf('No.'),
        leaf('13'),
        leaf('Tahun'),
        leaf('2003'),
      ),
    );
  });

  it('summarizes keywords, article references, and abbreviation widening for the search activity row', () => {
    const expanded = expandLegalRetrievalQuery(
      'wanprestasi termin KUHPer Pasal 1266',
    );
    expect(expanded.interpretation).toEqual({
      keywordCount: 3,
      articleReferenceCount: 1,
      expansions: [
        {
          source: 'KUHPer',
          abbreviation: 'KUHPer',
          expansion: 'kitab undang-undang hukum perdata',
        },
      ],
      truncatedExpansions: 0,
    });
  });

  it('counts phrases and multiword canonical forms as single keywords without counting Boolean operators', () => {
    const expanded = expandLegalRetrievalQuery(
      '"gross negligence" OR peraturan pemerintah Pasal 12 -fraud',
    );
    expect(expanded.interpretation).toEqual({
      keywordCount: 3,
      articleReferenceCount: 1,
      expansions: [
        {
          source: 'peraturan pemerintah',
          abbreviation: 'PP',
          expansion: 'peraturan pemerintah',
        },
      ],
      truncatedExpansions: 0,
    });
  });

  it('expands a multiword canonical expansion back to its abbreviation', () => {
    const expanded = expandLegalRetrievalQuery('peraturan pemerintah nomor 5');
    expect(expanded.expansionCount).toBe(1);
    expect(expanded.root).toEqual(
      or(group('pp', 'peraturan pemerintah'), leaf('nomor'), leaf('5')),
    );
  });

  it('prefers the longest overlapping expansion', () => {
    const expanded = expandLegalRetrievalQuery(
      'kitab undang-undang hukum perdata',
    );
    expect(expanded.expansionCount).toBe(1);
    expect(expanded.root).toEqual(
      group('kuhper', 'kitab undang-undang hukum perdata'),
    );
  });

  it('keeps user OR precedence outside the expansion group', () => {
    const expanded = expandLegalRetrievalQuery('alpha OR UU beta');
    expect(expanded.root).toEqual(
      or(leaf('alpha'), group('uu', 'undang-undang'), leaf('beta')),
    );
  });

  it('applies user negation to the whole expansion group', () => {
    const expanded = expandLegalRetrievalQuery('-UU');
    expect(expanded.root).toEqual(not(group('uu', 'undang-undang')));
  });

  it('preserves whitespace-separated dash negation before an expansion', () => {
    const expanded = expandLegalRetrievalQuery('alpha - UU');
    expect(expanded.root).toEqual(
      and(leaf('alpha'), not(group('uu', 'undang-undang'))),
    );
  });

  it('recognizes an exactly quoted abbreviation or expansion without letting quote syntax escape', () => {
    expect(expandLegalRetrievalQuery('"UU"').root).toEqual(
      group('uu', 'undang-undang'),
    );
    expect(expandLegalRetrievalQuery('"peraturan pemerintah"').root).toEqual(
      group('pp', 'peraturan pemerintah'),
    );
  });

  it('caps expansion groups deterministically', () => {
    const expanded = expandLegalRetrievalQuery('UU PP Perpres Perma Perda');
    expect(expanded.expansionCount).toBe(RETRIEVAL_EXPANSION_GROUP_LIMIT);
    expect(expanded.truncatedExpansions).toBe(1);
    expect(expanded.root).toEqual(
      or(
        group('uu', 'undang-undang'),
        group('pp', 'peraturan pemerintah'),
        group('perpres', 'peraturan presiden'),
        group('perma', 'peraturan mahkamah agung'),
        leaf('Perda'),
      ),
    );
  });
});

describe('compileTsqueryExpression', () => {
  it('renders tsquery operators in SQL while every leaf remains a parameter', () => {
    const compiled = compileTsqueryExpression(
      group('uu', 'undang-undang'),
      'pg_catalog.english',
      12,
    );
    expect(compiled.sql).toBe(
      "(websearch_to_tsquery('pg_catalog.english', $12) || websearch_to_tsquery('pg_catalog.english', $13))",
    );
    expect(compiled.params).toEqual(['uu', '"undang-undang"']);
    expect(compiled.nextParamIndex).toBe(14);
  });

  it('parenthesizes nested AND/OR/NOT structure explicitly', () => {
    const compiled = compileTsqueryExpression(
      or(leaf('alpha'), and(group('uu', 'undang-undang'), leaf('beta'))),
      'pg_catalog.english',
      3,
    );
    expect(compiled.sql).toBe(
      "(websearch_to_tsquery('pg_catalog.english', $3) || ((websearch_to_tsquery('pg_catalog.english', $4) || websearch_to_tsquery('pg_catalog.english', $5)) && websearch_to_tsquery('pg_catalog.english', $6)))",
    );
    expect(compiled.params).toEqual(['alpha', 'uu', '"undang-undang"', 'beta']);
  });

  it('renders SQL NULL for an empty query tree', () => {
    expect(compileTsqueryExpression(null, 'pg_catalog.english', 3)).toEqual({
      sql: 'NULL::tsquery',
      params: [],
      nextParamIndex: 3,
    });
  });
});
