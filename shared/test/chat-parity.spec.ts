import { describe, expect, it } from 'vitest';
import {
  ARTIFACT_TOOL_IDS,
  AskUserToolInputSchema,
  C2_MIGRATION_RESERVATIONS,
  CHAT_EFFORT_LEVELS,
  CHAT_TEXT_MAX_CHARS,
  CITATION_TOKEN_PATTERN,
  CITATION_TOOL_ID,
  ChatArtifactDataSchema,
  ChatCitationDataSchema,
  ChatEffortSchema,
  ChatExcerptInputSchema,
  ChatExcerptSchema,
  ChatMessageSchema,
  ChatModelOptionSchema,
  ChatSnapshotPartSchema,
  CitationLocationSchema,
  CitationRecordResultSchema,
  CreateChatInputSchema,
  DelegateSubagentToolInputSchema,
  DocumentEditCardSchema,
  DocumentEditChangeDecisionInputSchema,
  DocumentEditChangeSchema,
  DocumentOptionSearchInputSchema,
  DocumentPanelInfoSchema,
  EditDocumentApprovalDisplaySchema,
  GenerateDocxToolInputSchema,
  GenerateXlsxToolInputSchema,
  OperationAnswerChoiceSchema,
  QuickActionReorderInputSchema,
  RecordCitationsToolInputSchema,
  RunErrorCodeSchema,
  RunStreamEventSchema,
  SendMessageInputSchema,
  SpreadsheetContextSchema,
  UpdateChatSettingsInputSchema,
  XLSX_MEDIA_TYPE,
  normalizeCitationAnchor,
} from '../src/index.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const now = '2026-12-19T00:00:00.000Z';

const artifact = {
  v: 1,
  artifactId: id(1),
  operationId: id(2),
  runId: id(3),
  messageId: id(4),
  kind: 'docx',
  displayName: 'Opini Hukum Risiko Penyewa.docx',
  container: {
    kind: 'matter',
    projectId: id(5),
    label: 'Sengketa Sewa Menara Sudirman',
  },
  state: 'ready',
  progress: null,
  documentId: id(6),
  versionId: id(7),
  versionNumber: 1,
  failure: null,
  access: { canOpen: true, canDownload: true, canEdit: true },
  createdAt: now,
  updatedAt: now,
} as const;

describe('C2 migration reservations', () => {
  it('reserves numbers above C1 (0211) with no overlap', () => {
    const all = Object.values(C2_MIGRATION_RESERVATIONS).flat();
    expect(new Set(all).size).toBe(all.length);
    expect(Math.min(...all)).toBe(212);
    expect(C2_MIGRATION_RESERVATIONS.trackC).toEqual([]);
  });
});

describe('C2 artifact contracts', () => {
  it('accepts a ready artifact and rejects a ready artifact without a document', () => {
    expect(ChatArtifactDataSchema.parse(artifact).state).toBe('ready');
    expect(
      ChatArtifactDataSchema.safeParse({ ...artifact, documentId: null })
        .success,
    ).toBe(false);
  });

  it('never lets a failed or generating artifact expose a document version', () => {
    expect(
      ChatArtifactDataSchema.safeParse({
        ...artifact,
        state: 'failed',
        failure: {
          code: 'validation_failed',
          message: 'The file could not be validated.',
          retryable: true,
        },
      }).success,
    ).toBe(false);
    expect(
      ChatArtifactDataSchema.parse({
        ...artifact,
        state: 'generating',
        documentId: null,
        versionId: null,
        versionNumber: null,
        progress: { stage: 'rendering' },
        access: { canOpen: false, canDownload: false, canEdit: false },
      }).state,
    ).toBe('generating');
  });

  it('bounds DOCX generation input and rejects HTML-like block types', () => {
    const docx = GenerateDocxToolInputSchema.parse({
      title: 'Opini Hukum Risiko Penyewa',
      sections: [
        {
          heading: 'Ringkasan risiko',
          level: 1,
          blocks: [
            { type: 'paragraph', text: 'Penyewa menanggung denda [^1].' },
            {
              type: 'table',
              header: ['Pasal', 'Risiko'],
              rows: [['5', 'Denda']],
            },
          ],
        },
      ],
    });
    expect(docx.sections).toHaveLength(1);
    expect(
      GenerateDocxToolInputSchema.safeParse({
        title: 'x',
        sections: [
          {
            heading: 'h',
            level: 1,
            blocks: [{ type: 'html', text: '<script>' }],
          },
        ],
      }).success,
    ).toBe(false);
  });

  it('bounds XLSX generation: sheet names, formulas, and duplicate names', () => {
    const sheet = {
      name: 'Jadwal',
      columns: [
        { header: 'Tanggal', numFmt: 'dd/mm/yyyy' },
        { header: 'Jumlah' },
      ],
      rows: [
        [{ date: '2026-01-31' }, 1000],
        [null, { formula: 'SUM(B2:B2)' }],
      ],
      frozenRows: 1,
    };
    expect(
      GenerateXlsxToolInputSchema.parse({ title: 'Rekap', sheets: [sheet] })
        .sheets,
    ).toHaveLength(1);
    expect(
      GenerateXlsxToolInputSchema.safeParse({
        title: 'Rekap',
        sheets: [sheet, sheet],
      }).success,
    ).toBe(false);
    expect(
      GenerateXlsxToolInputSchema.safeParse({
        title: 'Rekap',
        sheets: [{ ...sheet, name: 'Bad/Name' }],
      }).success,
    ).toBe(false);
    expect(ARTIFACT_TOOL_IDS.xlsx).toBe('generate_xlsx');
    expect(XLSX_MEDIA_TYPE).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  });

  it('carries artifact parts on the stream, snapshots, and assistant messages', () => {
    expect(
      RunStreamEventSchema.parse({
        version: 1,
        runId: id(3),
        type: 'data-artifact',
        id: 'artifact-1',
        data: artifact,
      }).type,
    ).toBe('data-artifact');
    expect(
      ChatSnapshotPartSchema.parse({
        type: 'data-artifact',
        id: 'a',
        data: artifact,
      }).type,
    ).toBe('data-artifact');
    const message = ChatMessageSchema.parse({
      id: id(4),
      role: 'assistant',
      parentId: id(9),
      runId: id(3),
      text: 'Done.',
      status: 'completed',
      reasoningSummary: null,
      reasoningDurationMs: null,
      feedback: null,
      operations: [],
      artifacts: [artifact],
      run: {
        modelId: 'openai/gpt-6-luna',
        modelLabel: 'GPT-6 Luna',
        effort: 'medium',
      },
      createdAt: now,
    });
    expect(message.role).toBe('assistant');
  });

  it('bounds the spreadsheet context window', () => {
    expect(
      SpreadsheetContextSchema.parse({
        documentId: id(1),
        versionId: id(2),
        sheets: [{ name: 'Jadwal', rowCount: 10, columnCount: 4 }],
        sheet: 'Jadwal',
        range: 'B3',
        window: {
          firstRow: 1,
          firstColumn: 1,
          cells: [[{ address: 'A1', text: 'Tanggal', formula: null }]],
        },
      }).range,
    ).toBe('B3');
  });
});

describe('C2 citation contracts', () => {
  it('normalizes legacy flat anchors into the location union', () => {
    expect(
      normalizeCitationAnchor({ pageStart: 4, pageEnd: 4, bbox: null }),
    ).toEqual({
      kind: 'pdf',
      page: 4,
      bbox: null,
    });
    expect(
      normalizeCitationAnchor({
        pageStart: null,
        paragraphStart: 12,
        paragraphEnd: 13,
      }),
    ).toEqual({
      kind: 'docx',
      paragraphStart: 12,
      paragraphEnd: 13,
      charStart: null,
      charEnd: null,
    });
    expect(
      normalizeCitationAnchor({ sheetName: 'Jadwal', range: 'B3:C4' }),
    ).toEqual({
      kind: 'xlsx',
      sheetName: 'Jadwal',
      range: 'B3:C4',
    });
    expect(normalizeCitationAnchor(null)).toBeNull();
    expect(
      normalizeCitationAnchor({ sheetName: 'S', range: 'not a range' }),
    ).toBeNull();
  });

  it('accepts a normalized location on wire citations', () => {
    const location = CitationLocationSchema.parse({
      kind: 'xlsx',
      sheetName: 'Jadwal',
      range: 'B3',
    });
    expect(
      ChatCitationDataSchema.parse({
        citationId: 'c1',
        chunkRef: { documentVersionId: id(2), chunkIndex: 0 },
        quote: '1.000.000',
        status: 'verified',
        tier: 1,
        ocrLowConfidence: false,
        anchor: null,
        location,
        position: 10,
      }).location,
    ).toEqual(location);
  });

  it('records citations in bounded batches and returns footnote tokens', () => {
    expect(CITATION_TOOL_ID).toBe('record_citations');
    expect(
      RecordCitationsToolInputSchema.safeParse({
        citations: Array.from({ length: 13 }, () => ({
          documentVersionId: id(2),
          chunkIndex: 0,
          quote: 'q',
        })),
      }).success,
    ).toBe(false);
    const result = CitationRecordResultSchema.parse({
      results: [
        {
          status: 'recorded',
          token: '[^3]',
          citationNumber: 3,
          verification: 'verified',
        },
        { status: 'refused', reason: 'quote_not_found' },
      ],
    });
    expect(result.results).toHaveLength(2);
    expect('see [^3] and [^12]'.match(CITATION_TOKEN_PATTERN)).toEqual([
      '[^3]',
      '[^12]',
    ]);
  });
});

describe('C2 document panel and edit review contracts', () => {
  it('describes panel state without storage URLs', () => {
    const info = DocumentPanelInfoSchema.parse({
      documentId: id(1),
      versionId: id(2),
      versionNumber: 3,
      displayName: 'PKS Pemasok.docx',
      mediaType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      container: { kind: 'matter', projectId: id(5), label: 'Matter' },
      state: 'ready',
      access: 'viewer',
      paths: {
        content: '/api/projects/x/documents/y/versions/3/content',
        download: null,
        page: '/matters/x/documents/y',
      },
    });
    expect(info.access).toBe('viewer');
    expect(
      DocumentPanelInfoSchema.safeParse({
        ...info,
        paths: { ...info.paths, content: 'https://s3.example/obj' },
      }).success,
    ).toBe(false);
  });

  it('carries the informed approval diff', () => {
    expect(
      EditDocumentApprovalDisplaySchema.parse({
        documentName: 'PKS Pemasok.docx',
        targetVersionLabel: 'Version 2',
        substitutions: [
          {
            ordinal: 0,
            before: '0,5% per hari',
            after: '0,1% per hari',
            contextBefore: 'denda keterlambatan sebesar ',
            contextAfter: ' dari nilai tagihan',
            reason: 'User asked for 0,1%',
            match: 'unique',
          },
        ],
      }).substitutions[0]?.match,
    ).toBe('unique');
  });

  it('models per-change state and single/bulk idempotent decisions', () => {
    const change = DocumentEditChangeSchema.parse({
      changeId: id(1),
      ordinal: 0,
      status: 'stale',
      staleReason: 'anchor_missing',
      before: 'a',
      after: 'b',
      contextBefore: '',
      contextAfter: '',
      reason: 'r',
      revisionAnchor: null,
      decidedByUserId: null,
      decidedAt: null,
    });
    expect(change.status).toBe('stale');
    expect(
      DocumentEditChangeSchema.safeParse({
        ...change,
        status: 'pending',
        staleReason: 'anchor_missing',
      }).success,
    ).toBe(false);
    expect(
      DocumentEditChangeDecisionInputSchema.parse({
        scope: 'change',
        changeId: id(1),
        decision: 'accept',
        requestId: id(2),
      }).scope,
    ).toBe('change');
    expect(
      DocumentEditChangeDecisionInputSchema.safeParse({
        scope: 'all',
        decision: 'reject',
      }).success,
    ).toBe(false);
    expect(DocumentEditCardSchema.shape.changes).toBeDefined();
  });
});

describe('C2 composer, model, effort, excerpts, questions', () => {
  it('orders effort levels and accepts low/medium', () => {
    expect(CHAT_EFFORT_LEVELS).toEqual(['low', 'medium', 'high', 'max']);
    expect(ChatEffortSchema.parse('medium')).toBe('medium');
    expect(CHAT_TEXT_MAX_CHARS).toBe(16_000);
  });

  it('sends model id, excerpts, and keeps excerpts bounded', () => {
    const excerpt = {
      sourceChatId: id(1),
      sourceMessageId: id(2),
      text: 'Penyewa wajib membayar denda.',
      range: { start: 0, end: 29 },
    };
    expect(ChatExcerptInputSchema.parse(excerpt).text).toContain('denda');
    expect(
      ChatExcerptInputSchema.safeParse({
        ...excerpt,
        range: { start: 5, end: 2 },
      }).success,
    ).toBe(false);
    const send = SendMessageInputSchema.parse({
      userMessageId: id(3),
      parentMessageId: null,
      text: 'Jadikan ini dasar klausul negosiasi.',
      effort: 'medium',
      modelId: 'openai/gpt-6-luna',
      excerpts: [excerpt],
    });
    expect(send.excerpts).toHaveLength(1);
    expect(
      SendMessageInputSchema.safeParse({
        ...send,
        excerpts: Array.from({ length: 5 }, () => excerpt),
      }).success,
    ).toBe(false);
    expect(
      CreateChatInputSchema.parse({
        chatId: id(4),
        userMessageId: id(5),
        requestId: id(6),
        text: 'Halo',
        effort: 'low',
        modelId: 'openai/gpt-6-luna',
      }).modelId,
    ).toBe('openai/gpt-6-luna');
    expect(
      ChatExcerptSchema.parse({
        ...excerpt,
        v: 1,
        excerptId: id(7),
        sourceRole: 'assistant',
        sourceStatus: 'unavailable',
      }).sourceStatus,
    ).toBe('unavailable');
  });

  it('describes model options and settings updates', () => {
    expect(
      ChatModelOptionSchema.parse({
        id: 'openai/gpt-6-luna',
        label: 'GPT-6 Luna',
        description: 'Balanced default model.',
        isDefault: true,
        available: true,
        unavailableReason: null,
        efforts: ['low', 'medium', 'high', 'max'],
      }).isDefault,
    ).toBe(true);
    expect(UpdateChatSettingsInputSchema.safeParse({}).success).toBe(false);
    expect(UpdateChatSettingsInputSchema.parse({ effort: 'max' }).effort).toBe(
      'max',
    );
  });

  it('adds the document-request question kind and its answer', () => {
    expect(
      AskUserToolInputSchema.parse({
        questions: [
          {
            questionId: 'q1',
            kind: 'document',
            text: 'Which contract should I summarize?',
            suggestedDocumentIds: [id(1)],
          },
        ],
      }).questions[0]?.kind,
    ).toBe('document');
    expect(
      OperationAnswerChoiceSchema.parse({
        kind: 'document',
        documentId: id(1),
        documentVersionId: id(2),
      }).kind,
    ).toBe('document');
    expect(DocumentOptionSearchInputSchema.parse({ query: 'PKS' }).limit).toBe(
      20,
    );
  });

  it('reorders quick actions atomically with a revision', () => {
    expect(
      QuickActionReorderInputSchema.safeParse({
        orderedIds: [id(1), id(1)],
        expectedRevision: 0,
      }).success,
    ).toBe(false);
    expect(
      QuickActionReorderInputSchema.parse({
        orderedIds: [id(1), id(2)],
        expectedRevision: 3,
      }).expectedRevision,
    ).toBe(3);
  });
});

describe('C2 runtime contracts', () => {
  it('adds the model timeout error and delegation continuation', () => {
    expect(RunErrorCodeSchema.parse('AI_MODEL_TIMEOUT')).toBe(
      'AI_MODEL_TIMEOUT',
    );
    expect(
      DelegateSubagentToolInputSchema.parse({
        title: 'Lanjutkan',
        task: 'Continue the prior review',
        continueDelegationId: id(1),
      }).continueDelegationId,
    ).toBe(id(1));
  });
});
