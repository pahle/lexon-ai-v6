import { describe, expect, it } from 'vitest';
import {
  buildDocumentRetrievalQuery,
  decodeDocumentRetrievalCursor,
  DocumentRetrievalInputError,
  encodeDocumentRetrievalCursor,
  parseDocumentRetrievalInput,
  shouldActivateDocumentRetrievalTrigram,
} from '../../src/modules/documents/retrieval/document-retrieval.service.js';

const matterId = '018f3f52-8a65-7b5c-b3c2-6a25d1e53a03';
const documentId = '018f3f52-8a65-7b5c-b3c2-6a25d1e53a04';

describe('parseDocumentRetrievalInput', () => {
  it('requires the identifier belonging to an explicit matter or document scope', () => {
    expect(() =>
      parseDocumentRetrievalInput({ query: 'alpha', scope: 'matter' }),
    ).toThrow(DocumentRetrievalInputError);
    expect(() =>
      parseDocumentRetrievalInput({ query: 'alpha', scope: 'document' }),
    ).toThrow(DocumentRetrievalInputError);
    expect(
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
    expect(
      decodeDocumentRetrievalCursor(encodeDocumentRetrievalCursor(cursor)),
    ).toEqual(cursor);
  });

  it('rejects malformed cursors instead of silently restarting pagination', () => {
    expect(() => decodeDocumentRetrievalCursor('not-a-cursor')).toThrow(
      DocumentRetrievalInputError,
    );
  });
});

describe('buildDocumentRetrievalQuery', () => {
  it('builds a thin controlled-function call with tsquery leaf parameters starting after the function inputs', () => {
    const input = parseDocumentRetrievalInput({
      query: 'UU No. 13',
      scope: 'matter',
      matterId,
      limit: 20,
    });
    const built = buildDocumentRetrievalQuery(input);
    expect(built.sql).toMatch(/^SELECT ops\.document_retrieval_search\(/u);
    expect(built.sql).toContain(
      "websearch_to_tsquery('pg_catalog.english', $12)",
    );
    expect(built.sql).toContain(
      "websearch_to_tsquery('app.lexon_indonesian', $12)",
    );
    expect(built.sql).toContain('$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11');
    expect(built.sql).not.toContain('WITH scope_versions');
    expect(built.sql).not.toContain('app.document_chunks');
    expect(built.sql).not.toContain('UU No. 13');
    expect(built.params.slice(0, 11)).toEqual([
      'UU No. 13',
      null,
      null,
      null,
      20,
      matterId,
      null,
      'matter',
      true,
      0.5,
      null,
    ]);
  });

  it('passes explicit personal-library, firm-library, and document scopes as typed function inputs rather than embedded SQL', () => {
    for (const [input, matter, document, scope] of [
      [
        { query: 'alpha', scope: 'personal_library' },
        null,
        null,
        'personal_library',
      ],
      [{ query: 'alpha', scope: 'firm_library' }, null, null, 'firm_library'],
      [
        { query: 'alpha', scope: 'document', documentId },
        null,
        documentId,
        'document',
      ],
    ] as const) {
      const built = buildDocumentRetrievalQuery(
        parseDocumentRetrievalInput(input),
      );
      expect(built.params.slice(5, 8)).toEqual([matter, document, scope]);
      expect(built.sql).not.toContain("d.library_scope = 'personal'");
      expect(built.sql).not.toContain("d.library_scope = 'firm'");
      expect(built.sql).not.toContain('d.id =');
    }
  });

  it('uses the keyset cursor parameters when a cursor is supplied', () => {
    const cursor = encodeDocumentRetrievalCursor({
      rrfScore: '0.0163934426229508',
      documentVersionId: '018f3f52-8a65-7b5c-b3c2-6a25d1e53a05',
      chunkIndex: 3,
    });
    const input = parseDocumentRetrievalInput({ query: 'alpha', cursor });
    const built = buildDocumentRetrievalQuery(input);
    expect(built.params[1]).toBe('0.0163934426229508');
    expect(built.params[2]).toBe('018f3f52-8a65-7b5c-b3c2-6a25d1e53a05');
    expect(built.params[3]).toBe(3);
  });
});
