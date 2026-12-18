import { z } from 'zod';
import type { TenantSession } from './tenant-session.js';

export type JobQueue =
  'ai-interactive' | 'ai-batch' | 'document' | 'doc-ocr' | 'doc-convert';

export function isJobQueue(value: unknown): value is JobQueue {
  return (
    value === 'ai-interactive' ||
    value === 'ai-batch' ||
    value === 'document' ||
    value === 'doc-ocr' ||
    value === 'doc-convert'
  );
}

const contextSchema = z.strictObject({
  orgId: z.uuid(),
  userId: z.uuid().optional(),
});
const runContextSchema = z.strictObject({ orgId: z.uuid(), userId: z.uuid() });
const stepPayloadSchema = z.strictObject({
  runId: z.uuid(),
  sequence: z.number().int().positive().safe(),
  expectedVersion: z.number().int().positive().safe(),
});
export const JobEnvelopeSchema = z.discriminatedUnion('type', [
  z.strictObject({
    outboxId: z.uuid(),
    type: z.literal('platform.noop.v1'),
    ctx: contextSchema,
    payload: z.strictObject({ probeId: z.uuid() }),
  }),
  z.strictObject({
    outboxId: z.uuid(),
    type: z.literal('run.start.v1'),
    ctx: runContextSchema,
    payload: stepPayloadSchema,
  }),
  z.strictObject({
    outboxId: z.uuid(),
    type: z.literal('run.advance.v1'),
    ctx: runContextSchema,
    payload: stepPayloadSchema,
  }),
  z.strictObject({
    outboxId: z.uuid(),
    type: z.literal('run.resume.v1'),
    ctx: runContextSchema,
    payload: stepPayloadSchema,
  }),
  z.strictObject({
    outboxId: z.uuid(),
    type: z.literal('chat.title.v1'),
    ctx: runContextSchema,
    payload: z.strictObject({ chatId: z.uuid(), runId: z.uuid() }),
  }),
  z.strictObject({
    outboxId: z.uuid(),
    type: z.literal('chat.cleanup.v1'),
    ctx: runContextSchema,
    payload: z.strictObject({
      chatId: z.uuid(),
      phase: z.enum(['grace', 'purge_db', 'purge_valkey']).optional(),
    }),
  }),
  // F7: one document version per processing job; the worker pipeline scans,
  // validates, extracts, and chunks it. Cleanup drives physical object and
  // row removal after deletion. `document.reconcile.v1` is deliberately not
  // tenant-routed in v1 — the worker schedules reconciliation locally.
  z.strictObject({
    outboxId: z.uuid(),
    type: z.literal('document.process.v1'),
    ctx: runContextSchema,
    payload: z.strictObject({ documentVersionId: z.uuid() }),
  }),
  z.strictObject({
    outboxId: z.uuid(),
    type: z.literal('document.cleanup.v1'),
    ctx: runContextSchema,
    payload: z.strictObject({ documentId: z.uuid() }),
  }),
  // F7.1: OCR and preview jobs are enqueued machine-side — by the processing
  // pipeline completion transaction, the boot-time backfill sweep, or the
  // editor retry endpoint — so the context carries no mandatory user. Their
  // payloads are ids only.
  z.strictObject({
    outboxId: z.uuid(),
    type: z.literal('document.ocr.v1'),
    ctx: contextSchema,
    payload: z.strictObject({ documentVersionId: z.uuid() }),
  }),
  z.strictObject({
    outboxId: z.uuid(),
    type: z.literal('document.preview.v1'),
    ctx: contextSchema,
    payload: z.strictObject({ documentVersionId: z.uuid() }),
  }),
  z.strictObject({
    outboxId: z.uuid(),
    type: z.literal('tabular.extract.v1'),
    ctx: runContextSchema,
    payload: z.strictObject({
      reviewId: z.uuid(),
      runId: z.uuid(),
      rowId: z.uuid(),
      generation: z.number().int().positive().safe(),
    }),
  }),
  z.strictObject({
    outboxId: z.uuid(),
    type: z.literal('tabular.export.v1'),
    ctx: runContextSchema,
    payload: z.strictObject({
      reviewId: z.uuid(),
      exportId: z.uuid(),
    }),
  }),
]);
export type JobEnvelope = Readonly<
  | {
      outboxId: string;
      type: 'platform.noop.v1';
      ctx: Readonly<{ orgId: string; userId?: string }>;
      payload: Readonly<{ probeId: string }>;
    }
  | {
      outboxId: string;
      type: 'run.start.v1' | 'run.advance.v1' | 'run.resume.v1';
      ctx: Readonly<{ orgId: string; userId: string }>;
      payload: Readonly<{
        runId: string;
        sequence: number;
        expectedVersion: number;
      }>;
    }
  | {
      outboxId: string;
      type: 'chat.title.v1';
      ctx: Readonly<{ orgId: string; userId: string }>;
      payload: Readonly<{ chatId: string; runId: string }>;
    }
  | {
      outboxId: string;
      type: 'chat.cleanup.v1';
      ctx: Readonly<{ orgId: string; userId: string }>;
      payload: Readonly<{
        chatId: string;
        phase?: 'grace' | 'purge_db' | 'purge_valkey';
      }>;
    }
  | {
      outboxId: string;
      type: 'document.process.v1';
      ctx: Readonly<{ orgId: string; userId: string }>;
      payload: Readonly<{ documentVersionId: string }>;
    }
  | {
      outboxId: string;
      type: 'document.cleanup.v1';
      ctx: Readonly<{ orgId: string; userId: string }>;
      payload: Readonly<{ documentId: string }>;
    }
  | {
      outboxId: string;
      type: 'document.ocr.v1' | 'document.preview.v1';
      ctx: Readonly<{ orgId: string; userId?: string }>;
      payload: Readonly<{ documentVersionId: string }>;
    }
  | {
      outboxId: string;
      type: 'tabular.export.v1';
      ctx: Readonly<{ orgId: string; userId: string }>;
      payload: Readonly<{
        reviewId: string;
        exportId: string;
      }>;
    }
  | {
      outboxId: string;
      type: 'tabular.extract.v1';
      ctx: Readonly<{ orgId: string; userId: string }>;
      payload: Readonly<{
        reviewId: string;
        runId: string;
        rowId: string;
        generation: number;
      }>;
    }
>;

export type RunStepJobEnvelope = Extract<
  JobEnvelope,
  { type: 'run.start.v1' | 'run.advance.v1' | 'run.resume.v1' }
>;

export function isRunStepJob(job: JobEnvelope): job is RunStepJobEnvelope {
  return (
    job.type === 'run.start.v1' ||
    job.type === 'run.advance.v1' ||
    job.type === 'run.resume.v1'
  );
}

export function parseJobEnvelope(input: unknown): JobEnvelope {
  const result = JobEnvelopeSchema.safeParse(input);
  // Zod issues can contain input values. Never expose them for queue metadata.
  if (!result.success) throw new Error('Invalid job envelope');
  const { outboxId, type, ctx } = result.data;
  const payload =
    result.data.type === 'chat.cleanup.v1'
      ? { ...result.data.payload, phase: result.data.payload.phase ?? 'grace' }
      : result.data.payload;
  return Object.freeze({
    outboxId,
    type,
    ctx: Object.freeze({
      orgId: ctx.orgId,
      ...(ctx.userId === undefined ? {} : { userId: ctx.userId }),
    }),
    payload: Object.freeze(payload),
  }) as JobEnvelope;
}

export type TenantJobHandler = (
  tx: TenantSession,
  job: JobEnvelope,
) => Promise<void>;
