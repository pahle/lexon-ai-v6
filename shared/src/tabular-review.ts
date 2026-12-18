import { z } from 'zod';

/** F13 tabular-review wire contracts. Labels, questions, values, reasoning,
 * citation excerpts, and notes are K1 content and may appear only in
 * authorized API payloads. Stream, job, audit, and telemetry contracts below
 * are deliberately ID/count/status/error-code-only by construction. */
export const TABULAR_REVIEW_NAME_MAX_CHARS = 160;
export const TABULAR_COLUMN_LABEL_MAX_CHARS = 120;
export const TABULAR_COLUMN_QUESTION_MAX_CHARS = 2_000;
export const TABULAR_CELL_MANUAL_NOTE_MAX_CHARS = 2_000;
export const TABULAR_COLUMN_OPTIONS_MAX = 100;
export const TABULAR_REVIEW_ROWS_MAX = 50;
export const TABULAR_REVIEW_COLUMNS_MAX = 20;

const IdSchema = z.uuid();
const IsoDateTimeSchema = z.iso.datetime();

function noUnsafeControl(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0)!;
    if (
      code <= 8 ||
      code === 11 ||
      code === 12 ||
      (code >= 14 && code <= 31) ||
      code === 127
    )
      return false;
  }
  return true;
}

function boundedText(max: number, minimum = 1) {
  return z
    .string()
    .refine(
      (value) =>
        value.trim().length >= minimum &&
        Array.from(value.trim()).length <= max &&
        noUnsafeControl(value),
      'Invalid text',
    )
    .transform((value) => value.trim());
}

export const TabularReviewScopeSchema = z.enum(['matter', 'standalone']);
export type TabularReviewScope = z.infer<typeof TabularReviewScopeSchema>;

export const TabularRoleSchema = z.enum(['viewer', 'editor', 'owner']);
export type TabularRole = z.infer<typeof TabularRoleSchema>;

export const TabularShareRoleSchema = z.enum(['viewer', 'editor']);
export type TabularShareRole = z.infer<typeof TabularShareRoleSchema>;

export const TabularOutputTypeSchema = z.enum([
  'text',
  'number',
  'currency',
  'yes_no',
  'single_select',
  'multi_select',
  'date',
]);
export type TabularOutputType = z.infer<typeof TabularOutputTypeSchema>;

export const TabularReviewStatusSchema = z.enum([
  'draft',
  'running',
  'rerun_needed',
  'complete',
]);
export type TabularReviewStatus = z.infer<typeof TabularReviewStatusSchema>;

export const TabularRunStatusSchema = z.enum([
  'queued',
  'running',
  'completed',
  'completed_with_errors',
  'failed',
  'cancelled',
]);
export type TabularRunStatus = z.infer<typeof TabularRunStatusSchema>;

export const TabularCellStatusSchema = z.enum([
  'pending',
  'running',
  'done',
  'error',
  'stale',
  'cancelled',
]);
export type TabularCellStatus = z.infer<typeof TabularCellStatusSchema>;

export const TabularVerificationStateSchema = z.enum([
  'not_applicable',
  'pending',
  'verified',
  'unverified',
  'low_confidence',
]);
export type TabularVerificationState = z.infer<
  typeof TabularVerificationStateSchema
>;

export const TabularExportStatusSchema = z.enum([
  'queued',
  'running',
  'ready',
  'failed',
  'expired',
]);
export type TabularExportStatus = z.infer<typeof TabularExportStatusSchema>;

export const TabularTypedValueSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text'), text: z.string().max(20_000) }),
  z.strictObject({
    type: z.literal('number'),
    value: z.number().finite(),
    unit: z.string().min(1).max(40).optional(),
  }),
  z.strictObject({
    type: z.literal('currency'),
    amount: z.number().finite(),
    currency: z.string().regex(/^[A-Z]{3}$/),
  }),
  z.strictObject({ type: z.literal('yes_no'), value: z.boolean() }),
  z.strictObject({
    type: z.literal('single_select'),
    option: z.string().min(1).max(200),
  }),
  z.strictObject({
    type: z.literal('multi_select'),
    options: z.array(z.string().min(1).max(200)).min(1).max(100),
  }),
  z.strictObject({
    type: z.literal('date'),
    date: z.iso.date(),
  }),
]);
export type TabularTypedValue = z.infer<typeof TabularTypedValueSchema>;

const ColumnOptionsSchema = z
  .array(z.string().min(1).max(200))
  .min(1)
  .max(TABULAR_COLUMN_OPTIONS_MAX);

export const TabularReviewCreateInputSchema = z.strictObject({
  name: boundedText(TABULAR_REVIEW_NAME_MAX_CHARS),
  matterId: IdSchema.nullable(),
});
export type TabularReviewCreateInput = z.infer<
  typeof TabularReviewCreateInputSchema
>;

export const TabularReviewUpdateInputSchema = z.strictObject({
  name: boundedText(TABULAR_REVIEW_NAME_MAX_CHARS),
  expectedVersion: z.number().int().min(1),
});
export type TabularReviewUpdateInput = z.infer<
  typeof TabularReviewUpdateInputSchema
>;

export const TabularColumnCreateInputSchema = z
  .strictObject({
    label: boundedText(TABULAR_COLUMN_LABEL_MAX_CHARS),
    question: boundedText(TABULAR_COLUMN_QUESTION_MAX_CHARS),
    outputType: TabularOutputTypeSchema,
    options: ColumnOptionsSchema.optional(),
    modelOverride: z.string().min(1).max(200).optional(),
    position: z
      .number()
      .int()
      .min(0)
      .max(TABULAR_REVIEW_COLUMNS_MAX - 1),
  })
  .refine(
    (input) =>
      input.outputType !== 'single_select' &&
      input.outputType !== 'multi_select'
        ? input.options === undefined
        : input.options !== undefined,
    'Invalid output options',
  );
export type TabularColumnCreateInput = z.infer<
  typeof TabularColumnCreateInputSchema
>;

export const TabularColumnUpdateInputSchema = z
  .strictObject({
    label: boundedText(TABULAR_COLUMN_LABEL_MAX_CHARS).optional(),
    question: boundedText(TABULAR_COLUMN_QUESTION_MAX_CHARS).optional(),
    outputType: TabularOutputTypeSchema.optional(),
    options: ColumnOptionsSchema.nullable().optional(),
    modelOverride: z.string().min(1).max(200).nullable().optional(),
    expectedVersion: z.number().int().min(1),
  })
  .refine(
    (input) =>
      Object.keys(input).some(
        (key) => key !== 'expectedVersion' && input[key as never] !== undefined,
      ),
    'No update supplied',
  );
export type TabularColumnUpdateInput = z.infer<
  typeof TabularColumnUpdateInputSchema
>;

export const TabularColumnReorderInputSchema = z.strictObject({
  columnIds: z.array(IdSchema).min(1).max(TABULAR_REVIEW_COLUMNS_MAX),
});
export type TabularColumnReorderInput = z.infer<
  typeof TabularColumnReorderInputSchema
>;

export const TabularRowAddInputSchema = z.strictObject({
  documentVersionId: IdSchema,
  position: z
    .number()
    .int()
    .min(0)
    .max(TABULAR_REVIEW_ROWS_MAX - 1),
});
export type TabularRowAddInput = z.infer<typeof TabularRowAddInputSchema>;

export const TabularRowReorderInputSchema = z.strictObject({
  rowIds: z.array(IdSchema).min(1).max(TABULAR_REVIEW_ROWS_MAX),
});
export type TabularRowReorderInput = z.infer<
  typeof TabularRowReorderInputSchema
>;

export const TabularRunEstimateInputSchema = z.strictObject({
  overwriteManualEdits: z.boolean().default(false),
});
export type TabularRunEstimateInput = z.infer<
  typeof TabularRunEstimateInputSchema
>;

export const TabularRunStartInputSchema = z.strictObject({
  estimateVersion: z.number().int().min(1),
  overwriteManualEdits: z.boolean().default(false),
  overwriteConfirmationToken: z.string().min(1).max(200).optional(),
});
export type TabularRunStartInput = z.infer<typeof TabularRunStartInputSchema>;

export const TabularCellRetryInputSchema = z.strictObject({
  rowIds: z.array(IdSchema).min(1).max(TABULAR_REVIEW_ROWS_MAX).optional(),
  columnIds: z
    .array(IdSchema)
    .min(1)
    .max(TABULAR_REVIEW_COLUMNS_MAX)
    .optional(),
});
export type TabularCellRetryInput = z.infer<typeof TabularCellRetryInputSchema>;

export const TabularManualEditInputSchema = z.strictObject({
  value: TabularTypedValueSchema.nullable(),
  expectedVersion: z.number().int().min(1),
  note: boundedText(TABULAR_CELL_MANUAL_NOTE_MAX_CHARS, 0).optional(),
});
export type TabularManualEditInput = z.infer<
  typeof TabularManualEditInputSchema
>;

export const TabularShareInputSchema = z.strictObject({
  userId: IdSchema,
  role: TabularShareRoleSchema,
});
export type TabularShareInput = z.infer<typeof TabularShareInputSchema>;

export const TabularShareUpdateInputSchema = z.strictObject({
  role: TabularShareRoleSchema,
});
export type TabularShareUpdateInput = z.infer<
  typeof TabularShareUpdateInputSchema
>;

export const TabularExportRequestInputSchema = z.strictObject({
  includeInactiveColumns: z.boolean().default(false),
});
export type TabularExportRequestInput = z.infer<
  typeof TabularExportRequestInputSchema
>;

export const TabularReviewChatSchema = z
  .strictObject({
    chatId: IdSchema,
    access: z.enum(['owner', 'reader']),
  })
  .or(z.strictObject({ chatId: z.null() }));
export type TabularReviewChat = z.infer<typeof TabularReviewChatSchema>;

export const TabularCitationSchema = z.strictObject({
  id: IdSchema,
  documentVersionId: IdSchema,
  page: z.number().int().min(1).nullable(),
  paragraph: z.number().int().min(1).nullable(),
  excerpt: z.string().min(1).max(4_000),
  verificationState: TabularVerificationStateSchema,
});
export type TabularCitation = z.infer<typeof TabularCitationSchema>;

export const TabularCellSchema = z.strictObject({
  rowId: IdSchema,
  columnId: IdSchema,
  status: TabularCellStatusSchema,
  value: TabularTypedValueSchema.nullable(),
  citations: z.array(TabularCitationSchema).max(20),
  verificationState: TabularVerificationStateSchema,
  manuallyEdited: z.boolean(),
  manualNote: z.string().max(TABULAR_CELL_MANUAL_NOTE_MAX_CHARS).nullable(),
  version: z.number().int().min(1),
  updatedAt: IsoDateTimeSchema,
});
export type TabularCell = z.infer<typeof TabularCellSchema>;

export const TabularColumnSchema = z.strictObject({
  id: IdSchema,
  reviewId: IdSchema,
  position: z.number().int().min(0),
  label: z.string().min(1).max(TABULAR_COLUMN_LABEL_MAX_CHARS),
  question: z.string().min(1).max(TABULAR_COLUMN_QUESTION_MAX_CHARS),
  outputType: TabularOutputTypeSchema,
  options: ColumnOptionsSchema.nullable(),
  modelOverride: z.string().min(1).max(200).nullable(),
  version: z.number().int().min(1),
});
export type TabularColumn = z.infer<typeof TabularColumnSchema>;

export const TabularRowSchema = z.strictObject({
  id: IdSchema,
  reviewId: IdSchema,
  position: z.number().int().min(0),
  documentId: IdSchema,
  documentVersionId: IdSchema,
  documentLabel: z.string().min(1).max(500),
  documentProjectId: IdSchema.nullable(),
  libraryScope: z.enum(['personal', 'firm']).nullable(),
  libraryKind: z.enum(['files', 'templates']).nullable(),
  version: z.number().int().min(1),
});
export type TabularRow = z.infer<typeof TabularRowSchema>;

export const TabularReviewSummarySchema = z.strictObject({
  id: IdSchema,
  matterId: IdSchema.nullable(),
  scope: TabularReviewScopeSchema,
  name: z.string().min(1).max(TABULAR_REVIEW_NAME_MAX_CHARS),
  version: z.number().int().min(1),
  status: TabularReviewStatusSchema,
  rowCount: z.number().int().min(0).max(TABULAR_REVIEW_ROWS_MAX),
  columnCount: z.number().int().min(0).max(TABULAR_REVIEW_COLUMNS_MAX),
  role: TabularRoleSchema,
  canEdit: z.boolean(),
  canRun: z.boolean(),
  canManageShares: z.boolean(),
  updatedAt: IsoDateTimeSchema,
});
export type TabularReviewSummary = z.infer<typeof TabularReviewSummarySchema>;

export const TabularReviewListRequestSchema = z.strictObject({
  cursor: z.string().min(1).max(512).optional(),
  limit: z.number().int().min(1).max(100).default(50),
  scope: TabularReviewScopeSchema.optional(),
  matterId: IdSchema.optional(),
  q: z.string().max(200).optional(),
});
export type TabularReviewListRequest = z.infer<
  typeof TabularReviewListRequestSchema
>;

export const TabularReviewListResponseSchema = z.strictObject({
  items: z.array(TabularReviewSummarySchema),
  nextCursor: z.string().nullable(),
});
export type TabularReviewListResponse = z.infer<
  typeof TabularReviewListResponseSchema
>;

export const TabularReviewDetailSchema = TabularReviewSummarySchema.extend({
  createdAt: IsoDateTimeSchema,
  columns: z.array(TabularColumnSchema).max(TABULAR_REVIEW_COLUMNS_MAX),
  rows: z.array(TabularRowSchema).max(TABULAR_REVIEW_ROWS_MAX),
  cells: z
    .array(TabularCellSchema)
    .max(TABULAR_REVIEW_ROWS_MAX * TABULAR_REVIEW_COLUMNS_MAX),
});
export type TabularReviewDetail = z.infer<typeof TabularReviewDetailSchema>;

export const TabularRunEstimateSchema = z.strictObject({
  version: z.number().int().min(1),
  rowCount: z.number().int().min(0),
  columnCount: z.number().int().min(0),
  targetCellCount: z.number().int().min(0),
  estimatedModelCalls: z.number().int().min(0),
  estimatedInputTokensMin: z.number().int().min(0),
  estimatedInputTokensMax: z.number().int().min(0),
  estimatedOutputTokens: z.number().int().min(0),
  estimatedCostUsdMin: z.number().min(0),
  estimatedCostUsdMax: z.number().min(0),
});
export type TabularRunEstimate = z.infer<typeof TabularRunEstimateSchema>;

export const TabularRunSchema = z.strictObject({
  id: IdSchema,
  reviewId: IdSchema,
  status: TabularRunStatusSchema,
  generation: z.number().int().min(1),
  targetCellCount: z.number().int().min(0),
  completedCellCount: z.number().int().min(0),
  errorCellCount: z.number().int().min(0),
  cancelledCellCount: z.number().int().min(0),
  startedAt: IsoDateTimeSchema.nullable(),
  completedAt: IsoDateTimeSchema.nullable(),
});
export type TabularRun = z.infer<typeof TabularRunSchema>;

export const TabularShareSchema = z.strictObject({
  userId: IdSchema,
  email: z.string().max(320),
  displayName: z.string().max(200).nullable(),
  role: TabularShareRoleSchema,
  createdAt: IsoDateTimeSchema,
});
export type TabularShare = z.infer<typeof TabularShareSchema>;

export const TabularExportSchema = z.strictObject({
  id: IdSchema,
  reviewId: IdSchema,
  status: TabularExportStatusSchema,
  requestedAt: IsoDateTimeSchema,
  completedAt: IsoDateTimeSchema.nullable(),
  expiresAt: IsoDateTimeSchema.nullable(),
});
export type TabularExport = z.infer<typeof TabularExportSchema>;

export const TabularReviewStreamEventSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('run_status'),
    reviewId: IdSchema,
    runId: IdSchema,
    status: TabularRunStatusSchema,
    generation: z.number().int().min(1),
    completedCellCount: z.number().int().min(0),
    errorCellCount: z.number().int().min(0),
    occurredAt: IsoDateTimeSchema,
  }),
  z.strictObject({
    type: z.literal('cell_status'),
    reviewId: IdSchema,
    rowId: IdSchema,
    columnId: IdSchema,
    status: TabularCellStatusSchema,
    version: z.number().int().min(1),
    occurredAt: IsoDateTimeSchema,
  }),
  z.strictObject({
    type: z.literal('cell_error'),
    reviewId: IdSchema,
    rowId: IdSchema,
    columnId: IdSchema,
    status: z.literal('error'),
    errorCode: z.string().min(1).max(120),
    version: z.number().int().min(1),
    occurredAt: IsoDateTimeSchema,
  }),
  z.strictObject({
    type: z.literal('export_status'),
    reviewId: IdSchema,
    exportId: IdSchema,
    status: TabularExportStatusSchema,
    occurredAt: IsoDateTimeSchema,
  }),
  z.strictObject({
    type: z.literal('snapshot_invalidated'),
    reviewId: IdSchema,
    reasonCode: z.string().min(1).max(120),
    occurredAt: IsoDateTimeSchema,
  }),
]);
export type TabularReviewStreamEvent = z.infer<
  typeof TabularReviewStreamEventSchema
>;

export const TABULAR_AUDIT_EVENT_TYPES = [
  'tabular_review.created',
  'tabular_review.deleted',
  'tabular_review.share_granted',
  'tabular_review.share_updated',
  'tabular_review.share_revoked',
  'tabular_review.run_started',
  'tabular_review.run_cancelled',
  'tabular_review.cell_manually_edited',
  'tabular_review.export_requested',
  'tabular_review.export_downloaded',
] as const;
export type TabularAuditEventType = (typeof TABULAR_AUDIT_EVENT_TYPES)[number];

export const TabularExtractionJobPayloadSchema = z.strictObject({
  reviewId: IdSchema,
  runId: IdSchema,
  rowId: IdSchema,
  generation: z.number().int().min(1),
});
export type TabularExtractionJobPayload = z.infer<
  typeof TabularExtractionJobPayloadSchema
>;

export const TabularExportJobPayloadSchema = z.strictObject({
  reviewId: IdSchema,
  exportId: IdSchema,
});
export type TabularExportJobPayload = z.infer<
  typeof TabularExportJobPayloadSchema
>;
