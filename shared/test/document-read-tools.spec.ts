import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as contractNamespace from '../src/index.js';
import {
  ComposerDocumentUploadReferenceSchema,
  DocumentFindActivityDataSchema,
  DocumentListActivityDataSchema,
  DocumentListToolInputSchema,
  DocumentReadActivityDataSchema,
  DocumentRetrievalCoverageSchema,
  DocumentSearchToolResultSchema,
  DocumentWaitActivityDataSchema,
  FindInDocumentToolInputSchema,
  ReadDocumentsToolInputSchema,
  ReadDocumentsToolResultSchema,
  FindInDocumentToolResultSchema,
  SendMessageInputSchema,
} from '../src/index.js';

const documentId = '11111111-0000-4000-8000-000000000001';
const versionId = '22222222-0000-4000-8000-000000000002';
const uploadSessionId = '33333333-0000-4000-8000-000000000003';
const fileId = '44444444-0000-4000-8000-000000000004';

describe('C1 document read tool contracts', () => {
  it('accepts the scope-derived list input and bounded read/find inputs', () => {
    expect(DocumentListToolInputSchema.parse({})).toEqual({});
    expect(
      ReadDocumentsToolInputSchema.parse({
        documents: [
          { documentVersionId: versionId, continuationToken: 'v1:p12' },
        ],
      }).documents,
    ).toHaveLength(1);
    expect(
      FindInDocumentToolInputSchema.parse({
        documentVersionId: versionId,
        phrase: 'force majeure',
        maxMatches: 10,
      }).maxMatches,
    ).toBe(10);
    expect(
      FindInDocumentToolInputSchema.safeParse({
        documentVersionId: versionId,
        phrase: 'x'.repeat(241),
      }).success,
    ).toBe(false);
  });

  it('carries which documents coverage omitted and why', () => {
    const coverage = DocumentRetrievalCoverageSchema.parse({
      totalDocuments: 3,
      searchedDocuments: 1,
      processing: [{ documentId, displayName: 'Processing.pdf' }],
      failed: [{ documentId, displayName: 'Failed.pdf' }],
      ocrIncomplete: [{ documentId, displayName: 'Scan.pdf' }],
      newerProcessing: [],
    });
    expect(coverage.ocrIncomplete[0]?.documentId).toBe(documentId);
    expect(() =>
      DocumentRetrievalCoverageSchema.parse({
        totalDocuments: 1,
        searchedDocuments: 2,
        processing: [],
        failed: [],
        ocrIncomplete: [],
        newerProcessing: [],
      }),
    ).toThrow();
  });

  it('validates the search result envelope with citations, coverage, and pagination', () => {
    const result = DocumentSearchToolResultSchema.parse({
      status: 'ok',
      matches: [
        {
          citation: {
            documentId,
            documentVersionId: versionId,
            chunkIndex: 3,
            displayName: 'Agreement.pdf',
            pageStart: 2,
            pageEnd: 2,
          },
          excerpt: 'the obligation survives termination',
          score: 0.83,
        },
      ],
      coverage: {
        totalDocuments: 1,
        searchedDocuments: 1,
        processing: [],
        failed: [],
        ocrIncomplete: [],
        newerProcessing: [],
      },
      nextPage: null,
    });
    expect(result.matches[0]?.citation.chunkIndex).toBe(3);
  });

  it('defines compact activity rows without raw parser or model plumbing', () => {
    for (const schema of [
      DocumentWaitActivityDataSchema,
      DocumentListActivityDataSchema,
      DocumentReadActivityDataSchema,
      DocumentFindActivityDataSchema,
    ]) {
      expect(
        schema.safeParse({ operationId: versionId, state: 'done', raw: {} })
          .success,
      ).toBe(false);
    }
    expect(
      DocumentReadActivityDataSchema.parse({
        operationId: fileId,
        state: 'done',
        documents: [
          {
            documentVersionId: versionId,
            displayName: 'Agreement.pdf',
            positionKind: 'page',
            rangeLabel: 'pages 1–20',
            continued: true,
          },
        ],
      }).state,
    ).toBe('done');
  });


  it('returns ordered citable read segments instead of concatenated plumbing text', () => {
    const result = ReadDocumentsToolResultSchema.parse({
      status: 'ok',
      documents: [
        {
          documentId,
          documentVersionId: versionId,
          versionNumber: 1,
          displayName: 'Agreement.pdf',
          segments: [
            {
              chunkRef: { documentVersionId: versionId, chunkIndex: 2 },
              pageStart: 1,
              pageEnd: 1,
              paragraphStart: 4,
              paragraphEnd: 5,
              text: 'Pembayaran dilakukan dalam dua termin.',
            },
          ],
          positionKind: 'page',
          rangeLabel: 'page 1',
          continuation: null,
        },
      ],
      unavailable: [],
    });
    expect(result.documents[0]).not.toHaveProperty('text');
    expect(result.documents[0]?.segments[0]?.chunkRef).toEqual({
      documentVersionId: versionId,
      chunkIndex: 2,
    });
    expect(
      ReadDocumentsToolResultSchema.safeParse({
        status: 'ok',
        documents: [
          {
            documentId,
            documentVersionId: versionId,
            versionNumber: 1,
            displayName: 'Agreement.pdf',
            text: 'uncitable concatenated text',
            positionKind: 'page',
            rangeLabel: 'page 1',
            continuation: null,
          },
        ],
        unavailable: [],
      }).success,
    ).toBe(false);
  });

  it('returns chunk references with find matches so excerpts can be cited directly', () => {
    const result = FindInDocumentToolResultSchema.parse({
      status: 'ok',
      documentId,
      documentVersionId: versionId,
      displayName: 'Agreement.pdf',
      phrase: 'termin pembayaran',
      matches: [
        {
          chunkRef: { documentVersionId: versionId, chunkIndex: 4 },
          chunkIndex: 4,
          pageStart: 2,
          pageEnd: 2,
          excerpt: 'Termin pembayaran kedua jatuh tempo.',
        },
      ],
    });
    expect(result.matches[0]?.chunkRef?.chunkIndex).toBe(4);
  });

  it('advertises model-facing descriptions on every document tool input schema', () => {
    for (const schema of [
      DocumentListToolInputSchema,
      ReadDocumentsToolInputSchema,
      FindInDocumentToolInputSchema,
    ]) {
      const json = z.toJSONSchema(schema, { io: 'input' }) as {
        description?: string;
        properties?: Record<string, { description?: string }>;
      };
      expect(json.description, JSON.stringify(json)).toBeTruthy();
      for (const [key, property] of Object.entries(json.properties ?? {}))
        expect(property.description, key).toBeTruthy();
    }
  });

  it('removes dead parallel-track contracts and the never-produced composer container kind', () => {
    expect(contractNamespace).not.toHaveProperty('C1_MIGRATION_RESERVATIONS');
    expect(contractNamespace).not.toHaveProperty('DocumentReadToolBoundary');
    expect(
      ComposerDocumentUploadReferenceSchema.safeParse({
        uploadSessionId,
        fileId,
        displayName: 'Draft agreement.docx',
        mediaType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        state: 'processing',
        containerKind: 'composer_upload',
      }).success,
    ).toBe(false);
  });

  it('lets the composer reference upload-session files before extraction finishes', () => {
    const reference = ComposerDocumentUploadReferenceSchema.parse({
      uploadSessionId,
      fileId,
      displayName: 'Draft agreement.docx',
      mediaType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      state: 'processing',
    });
    expect(reference.documentVersionId).toBeUndefined();
    expect(
      SendMessageInputSchema.parse({
        userMessageId: fileId,
        parentMessageId: null,
        text: 'Summarize this draft',
        effort: 'high',
        documentUploads: [reference],
      }).documentUploads,
    ).toHaveLength(1);
  });

});
