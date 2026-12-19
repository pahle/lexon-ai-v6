import { z } from 'zod';

// Input schemas for the three F5 chat tools (spec §10 + brief decision 8).
// These are advertised to the model as JSON Schema and re-validated
// server-side on every tool proposal — the bounds are the contract.

const askUserOptionSchema = z.strictObject({
  label: z
    .string()
    .min(1)
    .max(80)
    .describe('Short option label shown to the user (max 80 characters).'),
  description: z
    .string()
    .max(140)
    .optional()
    .describe('Optional helper text under the label (max 140 characters).'),
});

const askUserQuestionBase = {
  questionId: z
    .string()
    .min(1)
    .describe(
      'Stable id for this question; echoed back in the answer payload.',
    ),
  text: z
    .string()
    .min(1)
    .max(300)
    .describe('The question shown to the user (max 300 characters).'),
};

const askUserOptionQuestion = (kind: 'single' | 'multiple') =>
  z.strictObject({
    ...askUserQuestionBase,
    kind: z
      .literal(kind)
      .describe(
        kind === 'single'
          ? 'The user picks exactly one option.'
          : 'The user may pick several options.',
      ),
    options: z
      .array(askUserOptionSchema)
      .min(2)
      .max(5)
      .describe('Two to five options the user can pick from.'),
    allowFreeText: z
      .boolean()
      .default(true)
      .describe(
        'Whether the user may also answer in free text. Defaults to true.',
      ),
  });

export const AskUserToolInputSchema = z.strictObject({
  questions: z
    .array(
      z.discriminatedUnion('kind', [
        askUserOptionQuestion('single'),
        askUserOptionQuestion('multiple'),
        z.strictObject({
          ...askUserQuestionBase,
          kind: z
            .literal('text')
            .describe('The user answers in free text; no options.'),
          // Present-but-undefined is allowed; any real value is refused
          // (`z.never()` advertises as `{"not":{}}` in JSON Schema).
          options: z
            .never()
            .optional()
            .describe('Must be absent for text questions.'),
          allowFreeText: z
            .never()
            .optional()
            .describe('Must be absent for text questions.'),
        }),
        // C2 #25: ask the user to pick one accessible document. Suggested ids
        // are hints only; the server drops any the user cannot access.
        z.strictObject({
          ...askUserQuestionBase,
          kind: z
            .literal('document')
            .describe('The user picks one document from a searchable list.'),
          suggestedDocumentIds: z
            .array(z.uuid())
            .max(8)
            .optional()
            .describe('Optional document ids to list first; never required.'),
          allowFreeText: z
            .boolean()
            .default(false)
            .describe('Whether the user may answer in free text instead.'),
          options: z
            .never()
            .optional()
            .describe('Must be absent for document questions.'),
        }),
      ]),
    )
    .min(1)
    .max(5)
    .describe('One to five questions asked together in one panel.'),
});
export type AskUserToolInput = z.infer<typeof AskUserToolInputSchema>;

export const DeadlineCalculatorToolInputSchema = z.strictObject({
  startDate: z.iso
    .date()
    .describe(
      'Start date as ISO YYYY-MM-DD within the covered calendar years.',
    ),
  amount: z
    .number()
    .int()
    .min(1)
    .max(3650)
    .describe('How many units to add; an integer from 1 to 3650.'),
  unit: z
    .enum(['calendar_days', 'working_days', 'months', 'years'])
    .describe(
      'The unit to add: calendar days, working days, months, or years.',
    ),
  countStartDay: z
    .boolean()
    .describe(
      'For calendar_days and working_days only: whether the start date counts as day one. Ignored for months and years.',
    ),
  nonWorkingDayRule: z
    .enum(['next_working_day', 'none'])
    .describe(
      'Whether a result landing on a weekend or holiday moves to the next working day.',
    ),
});
export type DeadlineCalculatorToolInput = z.infer<
  typeof DeadlineCalculatorToolInputSchema
>;

export const RenameChatToolInputSchema = z.strictObject({
  newTitle: z
    .string()
    .trim()
    .min(1)
    .refine((value) => Array.from(value).length <= 120)
    .describe('The new chat title: 1-120 characters after trimming.'),
});
export type RenameChatToolInput = z.infer<typeof RenameChatToolInputSchema>;

// F8 §S7 retrieval tool inputs. The scope vocabulary is shared with the
// retrieval service; cross-field validation happens here too because this is
// the exact JSON Schema boundary advertised to the model and revalidated by
// the engine before execution.
export const SearchDocumentsToolInputSchema = z
  .strictObject({
    query: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .describe('Legal search text; at most 1000 characters.'),
    scope: z
      .enum(['matter', 'personal_library', 'firm_library', 'document'])
      .optional()
      .describe(
        "Optional corpus filter: one matter, the caller's personal library, the firm library, or one document.",
      ),
    matterId: z
      .uuid()
      .optional()
      .describe('Required when scope is matter; must be omitted otherwise.'),
    documentId: z
      .uuid()
      .optional()
      .describe('Required when scope is document; must be omitted otherwise.'),
    page: z
      .string()
      .min(1)
      .max(1024)
      .optional()
      .describe('Opaque next-page cursor returned by a previous search.'),
  })
  .superRefine((value, context) => {
    const issue = (path: 'matterId' | 'documentId') =>
      context.addIssue({
        code: 'custom',
        path: [path],
        message: 'Invalid retrieval scope identifier',
      });
    if (value.scope === 'matter' && !value.matterId) issue('matterId');
    if (value.scope === 'document' && !value.documentId) issue('documentId');
    if (value.scope !== 'matter' && value.matterId) issue('matterId');
    if (value.scope !== 'document' && value.documentId) issue('documentId');
  });
export type SearchDocumentsToolInput = z.infer<
  typeof SearchDocumentsToolInputSchema
>;

export const ReadChunkToolInputSchema = z.strictObject({
  chunkRef: z
    .strictObject({
      documentVersionId: z
        .uuid()
        .describe(
          'Document version id exactly as returned by search_documents.',
        ),
      chunkIndex: z
        .number()
        .int()
        .min(0)
        .max(100_000)
        .describe(
          'Zero-based chunk index exactly as returned by search_documents.',
        ),
    })
    .describe('The chunk reference to read.'),
  includeNeighbors: z
    .boolean()
    .default(false)
    .describe('When true, include at most one adjacent chunk on each side.'),
});
export type ReadChunkToolInput = z.infer<typeof ReadChunkToolInputSchema>;

// F12 delegation tool input. Tasks must be self-contained because children
// receive no conversation history; documentIds are document ids, not version
// ids, and are revalidated against live caller access at admission.
export const DelegateSubagentToolInputSchema = z
  .strictObject({
    title: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .describe('Short user-safe delegation title (max 80 characters).'),
    task: z
      .string()
      .trim()
      .min(1)
      .max(4000)
      .describe(
        'Self-contained read-only research task for the subagent (max 4000 characters).',
      ),
    effort: z
      .enum(['quick', 'standard', 'deep'])
      .default('standard')
      .describe('Time, token, iteration, and web budget preset.'),
    documentIds: z
      .array(z.uuid())
      .max(32)
      .optional()
      .describe(
        'Optional document ids to scope retrieval; at most 32, all must remain accessible.',
      ),
    // C2 #39: continue an earlier delegation from this chat; scope may only
    // narrow.
    continueDelegationId: z
      .uuid()
      .optional()
      .describe(
        'Optional id of an earlier delegation in this chat to continue with its task and result.',
      ),
  })
  .superRefine((value, context) => {
    if (
      value.documentIds &&
      new Set(value.documentIds.map((id) => id.toLowerCase())).size !==
        value.documentIds.length
    )
      context.addIssue({
        code: 'custom',
        path: ['documentIds'],
        message: 'Document ids must be unique',
      });
  });
export type DelegateSubagentToolInput = z.infer<
  typeof DelegateSubagentToolInputSchema
>;

// F11 web research tool inputs (spec S4). The query cap is a hard input
// contract — anything longer is schema-invalid before reaching the provider.
export const WebSearchToolInputSchema = z.strictObject({
  query: z
    .string()
    .min(1)
    .max(400)
    .describe(
      'The web search query — public information only, never client, matter, or personal data (max 400 characters).',
    ),
});
export type WebSearchToolInput = z.infer<typeof WebSearchToolInputSchema>;

export const ReadWebpageToolInputSchema = z.strictObject({
  url: z
    .string()
    .min(1)
    .max(2048)
    .describe(
      'The http(s) URL to read — must come from search results in this conversation, a same-host link on a page already read, or the user.',
    ),
  offset: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe(
      'Character offset for pagination, exactly as returned in next_offset by a previous read.',
    ),
});
export type ReadWebpageToolInput = z.infer<typeof ReadWebpageToolInputSchema>;

// F21 skills tool inputs (spec S5). `name` resolves by exact skill name across
// built-in and accessible custom skills; `path` is the strict single-level
// reference path validated identically to the REST surface (S3/S6).
export const LoadSkillToolInputSchema = z.strictObject({
  name: z
    .string()
    .min(1)
    .max(64)
    .describe(
      'The exact skill name (lowercase-hyphenated) as listed in the skills catalog — built-in or custom.',
    ),
});
export type LoadSkillToolInput = z.infer<typeof LoadSkillToolInputSchema>;

export const ReadSkillReferenceToolInputSchema = z.strictObject({
  name: z
    .string()
    .min(1)
    .max(64)
    .describe('The exact skill name that owns the reference file.'),
  path: z
    .string()
    .min(1)
    .max(200)
    .describe(
      'The reference path exactly as listed by load_skill, e.g. references/statutory-citations.md — single level, never a traversal.',
    ),
});
export type ReadSkillReferenceToolInput = z.infer<
  typeof ReadSkillReferenceToolInputSchema
>;

// Feature-gated capability registry (spec S5): capabilities listed here are
// granted only when the FeatureAvailability provider says the feature is
// available for the acting user. Frozen — extending requires a contract
// change, not engine branching.
export const FEATURE_GATED_CAPABILITIES: Readonly<Record<string, true>> =
  Object.freeze({
    'webresearch.read': true,
    'skills.read': true,
    'tabular.read': true,
    'editor.write': true,
  });
