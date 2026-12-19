import { z } from 'zod';

// C2 chat parity contracts (spec docs/superpowers/specs/2026-12-19-c2-design.md
// §5). Frozen by Track 0; owning tracks may only make optional fields
// mandatory for their own emitters. This module must not import chat.ts or
// ai-run.ts: both import from here.

const uuid = z.uuid();
const timestamp = z.iso.datetime();
const label = z.string().trim().min(1).max(240);

/** C2 migration ownership (A28). C1 Track C still owns 0211. */
export const C2_MIGRATION_RESERVATIONS = Object.freeze({
  trackA: [212],
  trackB: [213],
  trackC: [],
  trackD: [214],
  trackE: [215],
  lead: [216],
} as const);

// ---------------------------------------------------------------- effort/text

/** Ordered from cheapest/fastest to most thorough (A16). */
export const CHAT_EFFORT_LEVELS = ['low', 'medium', 'high', 'max'] as const;
export const ChatEffortSchema = z.enum(CHAT_EFFORT_LEVELS);
export type ChatEffort = z.infer<typeof ChatEffortSchema>;

/** A24: composer/message limit in Unicode code points. Track D switches the
 * chat text refinement from the legacy 16,384-byte rule to this value. */
export const CHAT_TEXT_MAX_CHARS = 16_000;

export const XLSX_MEDIA_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const A1_CELL = '[A-Z]{1,3}[1-9][0-9]{0,6}';
export const A1_RANGE_PATTERN = new RegExp(`^${A1_CELL}(?::${A1_CELL})?$`);
const a1Range = z.string().regex(A1_RANGE_PATTERN);

/** Excel sheet-name rules: 1–31 characters, none of `[]:*?/\`, and no
 * leading/trailing apostrophe. */
export const SpreadsheetSheetNameSchema = z
  .string()
  .min(1)
  .max(31)
  .refine((name) => !/[[\]:*?/\\]/.test(name), {
    error: 'Sheet names cannot contain [ ] : * ? / \\',
  })
  .refine((name) => !name.startsWith("'") && !name.endsWith("'"), {
    error: 'Sheet names cannot start or end with an apostrophe',
  });

// ------------------------------------------------------------------ artifacts

export const ARTIFACT_TOOL_IDS = Object.freeze({
  docx: 'generate_docx',
  xlsx: 'generate_xlsx',
} as const);

export const ArtifactKindSchema = z.enum(['docx', 'xlsx']);
export type ArtifactKind = z.infer<typeof ArtifactKindSchema>;

export const ArtifactStateSchema = z.enum(['generating', 'ready', 'failed']);
export type ArtifactState = z.infer<typeof ArtifactStateSchema>;

export const ArtifactProgressStageSchema = z.enum([
  'drafting',
  'rendering',
  'validating',
  'storing',
  'indexing',
]);
export type ArtifactProgressStage = z.infer<typeof ArtifactProgressStageSchema>;

export const ArtifactFailureCodeSchema = z.enum([
  'invalid_spec',
  'legal_hold',
  'access_denied',
  'render_failed',
  'validation_failed',
  'storage_failed',
  'timed_out',
  'cancelled',
]);
export type ArtifactFailureCode = z.infer<typeof ArtifactFailureCodeSchema>;

export const ArtifactContainerSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('matter'), projectId: uuid, label }),
  z.strictObject({ kind: z.literal('personal_library'), label }),
]);
export type ArtifactContainer = z.infer<typeof ArtifactContainerSchema>;

/** Live document reference rendered as an artifact card (#4). Re-emitted
 * with the same artifactId as it progresses; access is evaluated per viewer.
 * Never carries storage URLs. */
export const ChatArtifactDataSchema = z
  .strictObject({
    v: z.literal(1),
    artifactId: uuid,
    operationId: uuid,
    runId: uuid,
    messageId: uuid,
    kind: ArtifactKindSchema,
    displayName: label,
    container: ArtifactContainerSchema,
    state: ArtifactStateSchema,
    progress: z.strictObject({ stage: ArtifactProgressStageSchema }).nullable(),
    /** Present once ready; also present while a revision of an existing
     * artifact is generating or failed (the previous version stays intact). */
    documentId: uuid.nullable(),
    versionId: uuid.nullable(),
    versionNumber: z.number().int().positive().nullable(),
    failure: z
      .strictObject({
        code: ArtifactFailureCodeSchema,
        message: label,
        retryable: z.boolean(),
      })
      .nullable(),
    access: z.strictObject({
      canOpen: z.boolean(),
      canDownload: z.boolean(),
      canEdit: z.boolean(),
    }),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .superRefine((artifact, context) => {
    const issue = (path: string, message: string) =>
      context.addIssue({ code: 'custom', path: [path], message });
    if (artifact.state === 'ready') {
      if (artifact.documentId === null)
        issue('documentId', 'Ready artifacts reference a document');
      if (artifact.versionId === null)
        issue('versionId', 'Ready artifacts reference a version');
      if (artifact.versionNumber === null)
        issue('versionNumber', 'Ready artifacts carry a version number');
    } else {
      // No phantom downloads: only ready artifacts expose a version.
      if (artifact.versionId !== null)
        issue('versionId', 'Only ready artifacts expose a version');
      if (artifact.access.canDownload)
        issue('access', 'Only ready artifacts are downloadable');
    }
    if ((artifact.state === 'failed') !== (artifact.failure !== null))
      issue(
        'failure',
        'Failure details are present exactly when the artifact failed',
      );
    if (artifact.state !== 'generating' && artifact.progress !== null)
      issue('progress', 'Only generating artifacts report progress');
  });
export type ChatArtifactData = z.infer<typeof ChatArtifactDataSchema>;

const docText = z.string().min(1).max(8_000);
const docCell = z.string().max(2_000);

const DocxBlockSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('paragraph'),
    text: docText.describe(
      'Paragraph text. Cite with [^n] tokens returned by record_citations.',
    ),
    style: z.enum(['normal', 'quote']).default('normal'),
  }),
  z.strictObject({
    type: z.literal('list'),
    ordered: z.boolean().default(false),
    items: z.array(z.string().min(1).max(2_000)).min(1).max(100),
  }),
  z
    .strictObject({
      type: z.literal('table'),
      header: z.array(z.string().min(1).max(200)).min(1).max(12),
      rows: z.array(z.array(docCell).max(12)).max(200),
    })
    .refine(
      (table) => table.rows.every((row) => row.length === table.header.length),
      {
        error: 'Every table row must have one cell per header column',
      },
    ),
]);

const artifactBase = {
  title: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .describe('Document title shown inside the file.'),
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .optional()
    .describe(
      'Proposed file name without a path; the server sanitizes it and makes it unique.',
    ),
  artifactId: uuid
    .optional()
    .describe(
      'Only to create a new version of an artifact made earlier in this chat.',
    ),
};

export const GenerateDocxToolInputSchema = z.strictObject({
  ...artifactBase,
  sections: z
    .array(
      z.strictObject({
        heading: z.string().trim().min(1).max(200),
        level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
        blocks: z.array(DocxBlockSchema).min(1).max(200),
      }),
    )
    .min(1)
    .max(60),
  style: z
    .strictObject({
      bodyFont: z
        .enum(['Times New Roman', 'Calibri', 'Arial', 'Cambria'])
        .optional(),
      baseFontSizePt: z.number().int().min(9).max(14).optional(),
      lineSpacing: z.enum(['single', '1.15', '1.5', 'double']).optional(),
      orientation: z.enum(['portrait', 'landscape']).optional(),
    })
    .optional(),
});
export type GenerateDocxToolInput = z.infer<typeof GenerateDocxToolInputSchema>;

const FORBIDDEN_FORMULA =
  /\b(WEBSERVICE|FILTERXML|HYPERLINK|IMPORTXML|IMPORTDATA|RTD|CALL|REGISTER(?:\.ID)?|EXEC)\s*\(/i;

export const SpreadsheetCellInputSchema = z.union([
  z.null(),
  z.string().max(2_000),
  z.number().finite(),
  z.boolean(),
  z.strictObject({ date: z.iso.date() }),
  z.strictObject({
    formula: z
      .string()
      .min(1)
      .max(1_000)
      .refine(
        (formula) => !formula.includes('[') && !FORBIDDEN_FORMULA.test(formula),
        {
          error:
            'Formulas cannot reference other workbooks or call external functions',
        },
      ),
    result: z
      .union([z.string().max(2_000), z.number().finite(), z.boolean()])
      .optional(),
  }),
]);
export type SpreadsheetCellInput = z.infer<typeof SpreadsheetCellInputSchema>;

const SpreadsheetSheetInputSchema = z
  .strictObject({
    name: SpreadsheetSheetNameSchema,
    columns: z
      .array(
        z.strictObject({
          header: z.string().min(1).max(200),
          width: z.number().int().min(4).max(100).optional(),
          numFmt: z.string().min(1).max(64).optional(),
        }),
      )
      .min(1)
      .max(50),
    rows: z.array(z.array(SpreadsheetCellInputSchema).max(50)).max(2_000),
    frozenRows: z.number().int().min(0).max(5).optional(),
    frozenColumns: z.number().int().min(0).max(3).optional(),
    headerStyle: z
      .strictObject({
        bold: z.boolean().optional(),
        fill: z.enum(['none', 'muted', 'tint']).optional(),
      })
      .optional(),
  })
  .refine(
    (sheet) => sheet.rows.every((row) => row.length <= sheet.columns.length),
    {
      error: 'Rows cannot have more cells than columns',
    },
  );

export const GenerateXlsxToolInputSchema = z
  .strictObject({
    ...artifactBase,
    sheets: z.array(SpreadsheetSheetInputSchema).min(1).max(10),
  })
  .refine(
    (input) =>
      new Set(input.sheets.map((sheet) => sheet.name.toLocaleLowerCase('en')))
        .size === input.sheets.length,
    { error: 'Sheet names must be unique' },
  );
export type GenerateXlsxToolInput = z.infer<typeof GenerateXlsxToolInputSchema>;

/** Model-visible tool result: no paths, no internal ids beyond the artifact. */
export const ArtifactGenerationToolResultSchema = z.strictObject({
  status: z.enum(['ready', 'failed']),
  artifactId: uuid,
  displayName: label,
  versionNumber: z.number().int().positive().nullable(),
  failure: z
    .strictObject({
      code: ArtifactFailureCodeSchema,
      message: label,
      retryable: z.boolean(),
    })
    .nullable(),
});
export type ArtifactGenerationToolResult = z.infer<
  typeof ArtifactGenerationToolResultSchema
>;

/** GET /api/documents/:documentId/versions/:versionId/sheet-context (#17). */
export const SpreadsheetContextSchema = z.strictObject({
  documentId: uuid,
  versionId: uuid,
  sheets: z
    .array(
      z.strictObject({
        name: SpreadsheetSheetNameSchema,
        rowCount: z.number().int().nonnegative(),
        columnCount: z.number().int().nonnegative(),
      }),
    )
    .max(50),
  sheet: SpreadsheetSheetNameSchema,
  range: a1Range.nullable(),
  window: z.strictObject({
    firstRow: z.number().int().positive(),
    firstColumn: z.number().int().positive(),
    cells: z
      .array(
        z
          .array(
            z.strictObject({
              address: a1Range,
              text: z.string().max(2_000),
              formula: z.string().max(1_000).nullable(),
            }),
          )
          .max(15),
      )
      .max(40),
  }),
});
export type SpreadsheetContext = z.infer<typeof SpreadsheetContextSchema>;

// ------------------------------------------------------------------ citations

const bbox = z.strictObject({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().nonnegative(),
  height: z.number().finite().nonnegative(),
});

/** Normalized citation location (A11). Chunk identities never appear here. */
export const CitationLocationSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('pdf'),
    page: z.number().int().positive(),
    bbox: bbox.nullable(),
  }),
  z.strictObject({
    kind: z.literal('docx'),
    paragraphStart: z.number().int().nonnegative(),
    paragraphEnd: z.number().int().nonnegative(),
    charStart: z.number().int().nonnegative().nullable(),
    charEnd: z.number().int().nonnegative().nullable(),
  }),
  z.strictObject({
    kind: z.literal('xlsx'),
    sheetName: SpreadsheetSheetNameSchema,
    range: a1Range,
  }),
]);
export type CitationLocation = z.infer<typeof CitationLocationSchema>;

/** Maps a persisted flat chunk anchor (F7/F8 shape, or the C2 XLSX shape
 * `{sheetName, range}`) to a location. Returns null when nothing usable is
 * present. Server and client use this one mapping. */
export function normalizeCitationAnchor(raw: unknown): CitationLocation | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
    return null;
  const anchor = raw as Record<string, unknown>;
  const number = (value: unknown) => (typeof value === 'number' ? value : null);
  let candidate: unknown = null;
  if (typeof anchor.sheetName === 'string')
    candidate = {
      kind: 'xlsx',
      sheetName: anchor.sheetName,
      range: anchor.range,
    };
  else if (number(anchor.pageStart) !== null)
    candidate = {
      kind: 'pdf',
      page: anchor.pageStart,
      bbox: bbox.safeParse(anchor.bbox).data ?? null,
    };
  else if (number(anchor.paragraphStart) !== null)
    candidate = {
      kind: 'docx',
      paragraphStart: anchor.paragraphStart,
      paragraphEnd: number(anchor.paragraphEnd) ?? anchor.paragraphStart,
      charStart: null,
      charEnd: null,
    };
  const parsed = CitationLocationSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export const CITATION_TOOL_ID = 'record_citations';
export const RECORD_CITATIONS_MAX_PER_CALL = 12;

/** Matches answer-text citation tokens `[^n]` (A8). Global: use with
 * `String.prototype.match`/`matchAll`/`replace`, not with `.test`. */
export const CITATION_TOKEN_PATTERN = /\[\^([1-9]\d{0,3})\]/g;

export const RecordCitationsToolInputSchema = z.strictObject({
  citations: z
    .array(
      z.strictObject({
        documentVersionId: uuid.describe(
          'Document version id exactly as returned by a read or search tool.',
        ),
        chunkIndex: z.number().int().min(0).max(100_000),
        quote: z
          .string()
          .min(1)
          .max(240)
          .describe(
            'The exact supporting text, copied verbatim from the chunk (max 240 characters).',
          ),
      }),
    )
    .min(1)
    .max(RECORD_CITATIONS_MAX_PER_CALL),
});
export type RecordCitationsToolInput = z.infer<
  typeof RecordCitationsToolInputSchema
>;

export const CitationRefusalReasonSchema = z.enum([
  'not_found',
  'not_accessible',
  'not_current_version',
  'quote_not_found',
]);

export const CitationRecordResultSchema = z.strictObject({
  results: z
    .array(
      z.discriminatedUnion('status', [
        z.strictObject({
          status: z.literal('recorded'),
          token: z.string().regex(/^\[\^[1-9]\d{0,3}\]$/),
          citationNumber: z.number().int().positive(),
          verification: z.enum(['verified', 'unverified']),
        }),
        z.strictObject({
          status: z.literal('refused'),
          reason: CitationRefusalReasonSchema,
        }),
      ]),
    )
    .max(RECORD_CITATIONS_MAX_PER_CALL),
});
export type CitationRecordResult = z.infer<typeof CitationRecordResultSchema>;

// ------------------------------------------------------------- document panel

const apiPath = z
  .string()
  .max(1_024)
  .regex(/^\/api\/[^\s]*$/);
const appPath = z
  .string()
  .max(1_024)
  .regex(/^\/(?!\/)[^\s]*$/);

/** GET /api/documents/:documentId/panel?versionId= (#16/#17). Inaccessible
 * or missing documents are a uniform 404, never a payload. */
export const DocumentPanelInfoSchema = z.strictObject({
  documentId: uuid,
  versionId: uuid,
  versionNumber: z.number().int().positive(),
  displayName: label,
  mediaType: z.string().min(1).max(255),
  container: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('matter'), projectId: uuid, label }),
    z.strictObject({ kind: z.literal('personal_library'), label }),
    z.strictObject({ kind: z.literal('firm_library'), label }),
  ]),
  state: z.enum(['ready', 'processing', 'failed', 'blocked']),
  access: z.enum(['owner', 'editor', 'viewer']),
  paths: z.strictObject({
    content: apiPath.nullable(),
    download: apiPath.nullable(),
    page: appPath,
  }),
});
export type DocumentPanelInfo = z.infer<typeof DocumentPanelInfoSchema>;

// ----------------------------------------------------- excerpts/attachments

export const EXCERPTS_PER_MESSAGE_MAX = 4;
export const EXCERPT_TEXT_MAX_CHARS = 4_000;

export const ExcerptRangeSchema = z
  .strictObject({
    start: z.number().int().nonnegative(),
    end: z.number().int().positive(),
  })
  .refine((range) => range.end > range.start, {
    error: 'Range end must follow start',
  });

export const ChatExcerptInputSchema = z.strictObject({
  sourceChatId: uuid,
  sourceMessageId: uuid,
  text: z
    .string()
    .refine((text) => text.trim().length > 0, {
      error: 'Excerpt must not be blank',
    })
    .refine((text) => Array.from(text).length <= EXCERPT_TEXT_MAX_CHARS, {
      error: `Excerpt must be at most ${EXCERPT_TEXT_MAX_CHARS} characters`,
    }),
  range: ExcerptRangeSchema.nullable(),
});
export type ChatExcerptInput = z.infer<typeof ChatExcerptInputSchema>;

export const ChatExcerptsInputSchema = z
  .array(ChatExcerptInputSchema)
  .max(EXCERPTS_PER_MESSAGE_MAX);

/** Persisted, immutable excerpt on a user message (#19/#20). */
export const ChatExcerptSchema = z.strictObject({
  ...ChatExcerptInputSchema.shape,
  v: z.literal(1),
  excerptId: uuid,
  sourceRole: z.enum(['user', 'assistant']),
  /** Evaluated per viewer at read time. */
  sourceStatus: z.enum(['available', 'unavailable']),
});
export type ChatExcerpt = z.infer<typeof ChatExcerptSchema>;

/** Display snapshot of a version-pinned attachment on a user message (#23). */
export const ChatMessageAttachmentSchema = z.strictObject({
  documentId: uuid,
  documentVersionId: uuid,
  versionNumber: z.number().int().positive().nullable(),
  displayName: label,
  mediaType: z.string().min(1).max(255),
});
export type ChatMessageAttachment = z.infer<typeof ChatMessageAttachmentSchema>;

// ------------------------------------------------------------ model / effort

const modelId = z.string().trim().min(1).max(160);
export const ChatModelIdSchema = modelId;

export const ChatModelOptionSchema = z
  .strictObject({
    id: modelId,
    label: z.string().trim().min(1).max(80),
    description: z.string().max(240),
    isDefault: z.boolean(),
    available: z.boolean(),
    unavailableReason: label.nullable(),
    efforts: z.array(ChatEffortSchema).min(1).max(CHAT_EFFORT_LEVELS.length),
  })
  .refine(
    (option) => option.available === (option.unavailableReason === null),
    {
      error: 'Unavailable models carry a plain reason; available ones do not',
    },
  );
export type ChatModelOption = z.infer<typeof ChatModelOptionSchema>;

export const ChatModelOptionsSchema = z.array(ChatModelOptionSchema).max(20);

export const ChatSettingsSchema = z.strictObject({
  modelId,
  effort: ChatEffortSchema,
});
export type ChatSettings = z.infer<typeof ChatSettingsSchema>;

export const UpdateChatSettingsInputSchema = z
  .strictObject({
    modelId: modelId.optional(),
    effort: ChatEffortSchema.optional(),
  })
  .refine(
    (input) => input.modelId !== undefined || input.effort !== undefined,
    {
      error: 'Change the model, the effort, or both',
    },
  );
export type UpdateChatSettingsInput = z.infer<
  typeof UpdateChatSettingsInputSchema
>;

/** Actual model/effort used by the run behind an assistant message (#26–#28). */
export const ChatRunMetadataSchema = z.strictObject({
  modelId,
  modelLabel: z.string().trim().min(1).max(80),
  effort: ChatEffortSchema.nullable(),
});
export type ChatRunMetadata = z.infer<typeof ChatRunMetadataSchema>;

/** GET /api/chats/document-options?query=&chatId=&limit=&cursor= (#24/#25). */
export const DocumentOptionSearchInputSchema = z.strictObject({
  query: z.string().trim().max(200).default(''),
  chatId: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().min(1).max(256).optional(),
});
export type DocumentOptionSearchInput = z.infer<
  typeof DocumentOptionSearchInputSchema
>;
