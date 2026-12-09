import { describe, expect, it } from 'vitest';
import { buildAuthorizationPredicate } from '../../src/infrastructure/db/index.js';
import {
  buildDocumentRetrievalQuery,
  decodeDocumentRetrievalCursor,
  DocumentRetrievalInputError,
  encodeDocumentRetrievalCursor,
  parseDocumentRetrievalInput,
  shouldActivateDocumentRetrievalTrigram,
} from '../../src/modules/documents/retrieval/document-retrieval.service.js';

const orgId = '018f3f52-8a65-7b5c-b3c2-6a25d1e53a01';
const userId = '018f3f52-8a65-7b5c-b3c2-6a25d1e53a02';
const matterId = '018f3f52-8a65-7b5c-b3c2-6a25d1e53a03';
const documentId = '018f3f52-8a65-7b5c-b3c2-6a25d1e53a04';

function authorization() {
  return buildAuthorizationPredicate({
    scope: 'document-retrieval',
    orgId,
    userId,
    excludeDeleted: true,
  });
}

describe('parseDocumentRetrievalInput', () => {
  it('requires the identifier belonging to an explicit matter or document scope', () => {
    expect(() =>
      parseDocumentRetrievalInput({ query: 'alpha', scope: 'matter' }),
    ).toThrow(DocumentRetrievalInputError);
    expect(() =>
      parseDocumentRetrievalInput({ query: 'alpha', scope: 'document' }),
    ).toThrow(DocumentRetrievalInputError);
    expect(() =>
      parseDocumentRetrievalInput({
        query: 'alpha',
        scope: 'matter',
        matterId,
      }),
    ).toMatchObject({ scope: 'matter', matterId });
  });

  it('rejects contradictory scope identifiers', () => {
    expect(() =>
      parseDocumentRetrievalInput({
        query: 'alpha',
        scope: 'firm_library',
        matterId,
      }),
    ).toThrow(DocumentRetrievalInputError);
  });
});

describe('shouldActivateDocumentRetrievalTrigram', () => {
  it('activates for short queries', () => {
    expect(shouldActivateDocumentRetrievalTrigram('zz')).toBe(true);
  });

  it('activates for long article-shaped citation queries', () => {
    expect(
      shouldActivateDocumentRetrievalTrigram(
        'pasal 12 ayat 1 dalam rumusan kontrak yang sangat panjang',
      ),
    ).toBe(true);
  });

  it('does not activate for long narrative-only queries', () => {
    expect(
      shouldActivateDocumentRetrievalTrigram(
        'penjelasan umum mengenai latar belakang transaksi para pihak',
      ),
    ).toBe(false);
  });
});

describe('retrieval cursor codec', () => {
  it('round-trips the exact keyset fields', () => {
    const cursor = {
      rrfScore: '0.0312345678901234',
      documentVersionId: '018f3f52-8a65-7b5c-b3c2-6a25d1e53a05',
      chunkIndex: 17,
    };
    expect(decodeDocumentRetrievalCursor(encodeDocumentRetrievalCursor(cursor))).toEqual(
      cursor,
    );
  });

  it('rejects malformed cursors instead of silently restarting pagination', () => {
    expect(() => decodeDocumentRetrievalCursor('not-a-cursor')).toThrow(
      DocumentRetrievalInputError,
    );
  });
});

describe('buildDocumentRetrievalQuery', () => {
  it('builds the single-round-trip RRF query with authorization inside scope computation', () => {
    const input = parseDocumentRetrievalInput({
      query: 'UU No. 13',
      scope: 'matter',
      matterId,
      limit: 20,
    });
    const built = buildDocumentRetrievalQuery(authorization(), input);
    expect(built.sql).toContain('WITH scope_versions AS MATERIALIZED');
    expect(built.sql).toContain('ops.lexon_project_access');
    expect(built.sql).toContain('d.project_id = $8::uuid');
    expect(built.sql).toContain('FULL OUTER JOIN');
    expect(built.sql).toContain('1.0/(60+fts.arm_rank)');
    expect(built.sql).toContain('1.0/(60+trgm.arm_rank)');
    expect(built.sql).toContain('word_similarity($3, c.text)');
    expect(built.sql).toContain('$3 <% c.text');
    expect(built.sql).toContain('ocr_incomplete');
    expect(built.sql).toContain('ORDER BY fused.rrf_score DESC, fused.document_version_id ASC, fused.chunk_index ASC');
    expect(built.sql).toContain('LIMIT $7 + 1');
    expect(built.sql).not.toContain('UU No. 13');
    expect(built.params.slice(0, 11)).toEqual([
      orgId,
      userId,
      'UU No. 13',
      null,
      null,
      null,
      20,
      matterId,
      null,
      true,
      0.5,
    ]);
  });

  it('emits the explicit personal-library, firm-library, and document filters in-query', () => {
    for (const [input, fragment] of [
      [
        { query: 'alpha', scope: 'personal_library' },
        "d.library_scope = 'personal'",
      ],
      [
        { query: 'alpha', scope: 'firm_library' },
        "d.library_scope = 'firm'",
      ],
      [
        { query: 'alpha', scope: 'document', documentId },
        'd.id = $9::uuid',
      ],
    ] as const) {
      const built = buildDocumentRetrievalQuery(
        authorization(),
        parseDocumentRetrievalInput(input),
      );
      expect(built.sql).toContain(fragment);
    }
  });

  it('uses the keyset cursor parameters when a cursor is supplied', () => {
    const cursor = encodeDocumentRetrievalCursor({
      rrfScore: '0.0163934426229508',
      documentVersionId: '018f3f52-8a65-7b5c-b3c2-6a25d1e53a05',
      chunkIndex: 3,
    });
    const input = parseDocumentRetrievalInput({ query: 'alpha', cursor });
    const built = buildDocumentRetrievalQuery(authorization(), input);
    expect(built.params[3]).toBe('0.0163934426229508');
    expect(built.params[4]).toBe('018f3f52-8a65-7b5c-b3c2-6a25d1e53a05');
    expect(built.params[5]).toBe(3);
    expect(built.sql).toContain('fused.rrf_score < $4::numeric');
    expect(built.sql).toContain('fused.document_version_id > $5::uuid');
    expect(built.sql).toContain('fused.chunk_index > $6::integer');
  });
});
