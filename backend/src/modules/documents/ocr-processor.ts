import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import type {
  TenantDatabase,
  TenantSession,
} from '../../infrastructure/db/index.js';
import { requireSession } from '../../infrastructure/db/index.js';
import type { JobEnvelope } from '../../infrastructure/db/index.js';
import type {
  EncryptedObjectStorage,
  OrganizationKeyProvider,
  StoragePort,
} from '../../infrastructure/storage/index.js';
import type { OcrAllowance } from './ocr-allowance.js';
import { OcrProgressThrottle } from './ocr-progress-throttle.js';
import { getDocumentMetrics, DocumentMetrics } from './document-metrics.js';
import { integrateOcrResult } from './pipeline/ocr-integrate.js';
import type { OcrRunResult } from './pipeline/ocr-runner.js';

/** F7.1 task 10 step 7 — the OCR job orchestrator (design spec §4.3). Runs as
 * a cleanup-work job on the doc-ocr lane:
 *
 * 1. Re-reads state and stops at the boundary for a deleted document (item
 *    21) — the deletion boundary is checked at job start AND again before
 *    integration, so a document deleted mid-job stops at the next boundary.
 *    Supersession deliberately does NOT stop the run (the spec-permitted
 *    branch: the older job finishes and its artifact attaches only to its
 *    own version — the integration is keyed on this version id throughout).
 * 2. Capacity gate: the job consumes only its FULL remaining page count from
 *    the per-org rolling bucket atomically, or NOTHING and waits in
 *    `waiting_capacity` — re-checked by delayed re-entry, never by holding a
 *    worker slot. The state machine is the idempotency record: consumption
 *    happens only while the state is queued/waiting_capacity, so BullMQ
 *    retries of a running job never double-consume. Order is
 *    consume-first-then-mark: a crash in the narrow window between them
 *    over-charges the org bounded by one job's pages, self-healing as the
 *    window slides — the conservative direction, documented in the ledger.
 * 3. Runs the driver child process through the injected runner; progress
 *    writes ride the throttle (spec §4.5 — a handful of invalidations for a
 *    long OCR, never one per page).
 * 4. Terminal states: done / done_partial (cap exclusion) / failed.
 *    Environmental failures throw for the BullMQ retry until the SQL-side
 *    attempt count reaches the bound (default 3 — BullMQ attempts are
 *    invisible to cleanup-work handlers); corrupt input fails once and never
 *    retries.
 *
 * Artifact ownership: the OCR artifact is stored under this version's own
 * kind prefix before integration; the integration definer attaches it to
 * this version only, so a superseded version's artifact never leaks onto the
 * current one. */

export interface OcrProcessorRunner {
  run(input: {
    plaintext?: Uint8Array;
    writeInput?: (path: string) => Promise<void>;
    pages: number[];
    sink: { storeArtifact(plaintext: Uint8Array): Promise<void> };
    onProgress?: (pagesDone: number) => void;
  }): Promise<OcrRunResult>;
}

export interface OcrProcessorDeps {
  database: TenantDatabase;
  storage: StoragePort;
  encrypted: EncryptedObjectStorage;
  keys: OrganizationKeyProvider;
  allowance: OcrAllowance;
  runner: OcrProcessorRunner;
  /** Spec §4.3 per-version page cap — default 500, startup-validated never
   * to exceed the org rolling allowance (M6 anti-deadlock). */
  pageCap: number;
  /** F7.1 task 10b: maximum selected pages in one OCRmyPDF child. Every
   * batch commits its encrypted artifact, page outcomes, chunks, and exact
   * progress before the next batch starts. */
  batchPages?: number;
  maxAttempts?: number;
  progressIntervalMs?: number;
  now?: () => number;
  metrics?: DocumentMetrics;
}

export function ocrArtifactObjectKey(input: {
  orgId: string;
  documentId: string;
  versionId: string;
  objectId: string;
}): string {
  return `active/${input.orgId}/${input.documentId}/${input.versionId}/ocr-artifact/${input.objectId}`;
}

interface OcrFacts {
  found: boolean;
  documentId?: string;
  status?: string;
  state?: string;
  pagesDone?: number | null;
  pagesTotal?: number | null;
  pageLimitTotal?: number | null;
  attempts?: number;
  pageCount?: number | null;
  objectKey?: string | null;
  convertedPdfObjectId?: string | null;
  lowTextPages?: unknown;
  artifactObjectId?: string | null;
  completedPages?: unknown;
  superseded?: boolean;
  documentDeleted?: boolean;
}

type CleanupOutcome =
  'complete' | 'pending' | Readonly<{ kind: 'pending'; retryAtMs: number }>;

export class OcrProcessor {
  readonly #maxAttempts: number;
  readonly #batchPages: number;
  readonly #progressIntervalMs: number;
  readonly #now: () => number;
  readonly #metrics: DocumentMetrics;

  constructor(private readonly deps: OcrProcessorDeps) {
    this.#maxAttempts = deps.maxAttempts ?? 3;
    this.#batchPages = Math.max(1, deps.batchPages ?? 15);
    this.#progressIntervalMs = deps.progressIntervalMs ?? 2000;
    this.#now = deps.now ?? Date.now;
    this.#metrics = deps.metrics ?? getDocumentMetrics();
  }

  async execute(job: JobEnvelope): Promise<CleanupOutcome> {
    if (job.type !== 'document.ocr.v1') throw new Error('Invalid job');
    const orgId = job.ctx.orgId;
    const versionId = job.payload.documentVersionId;

    const facts = await this.#facts(orgId, versionId);
    // Boundary stops: a missing/terminal version or a deleted document ends
    // the job silently — no capacity consumed, no state machine progress.
    if (!facts.found || facts.status !== 'ready') return 'complete';
    if (facts.documentDeleted === true) return 'complete';
    const state = facts.state;
    if (
      state === 'done' ||
      state === 'done_partial' ||
      state === 'failed' ||
      state === 'not_needed'
    )
      return 'complete';
    if (
      state !== 'queued' &&
      state !== 'waiting_capacity' &&
      state !== 'running'
    )
      return 'complete';

    const lowText = Array.isArray(facts.lowTextPages)
      ? facts.lowTextPages.filter(
          (page): page is number => typeof page === 'number' && page >= 1,
        )
      : [];
    const selected = [...lowText]
      .sort((a, b) => a - b)
      .slice(0, this.deps.pageCap);
    if (selected.length === 0) return 'complete';
    const excluded = lowText.filter((page) => !selected.includes(page));
    const completedPages = new Set(
      Array.isArray(facts.completedPages)
        ? facts.completedPages.filter(
            (page): page is number => typeof page === 'number' && page >= 1,
          )
        : [],
    );
    const remaining = selected.filter((page) => !completedPages.has(page));

    // Capacity gate — only while the state machine says the bucket has not
    // been charged for this run yet. The charge is the whole REMAINING capped
    // selection, never one batch: M6's all-or-nothing anti-deadlock rule is
    // unchanged by batching, and a resumed/requeued run does not repay for
    // pages already checkpointed.
    if (state === 'queued' || state === 'waiting_capacity') {
      const needed = remaining.length;
      if (needed < 1) return 'complete';
      const consume = await this.deps.allowance.consumePages(orgId, needed);
      if (!consume.consumed) {
        await this.#markWaiting(orgId, versionId);
        // Delayed re-entry carries the bucket's refill hint, clamped so a
        // pathological hint neither hot-loops nor starves the job.
        const hint = Math.min(Math.max(consume.retryAfterMs, 1000), 60000);
        return { kind: 'pending', retryAtMs: this.#now() + hint };
      }
    }

    const begun = await this.#begin(orgId, versionId);
    if (!begun.begun) return 'complete';
    const attempts = begun.attempts ?? 1;

    // The OCR source: the converted PDF when the pipeline produced one, the
    // original otherwise — exactly the extraction source rule of §4.2. The
    // writer streams segmented plaintext straight into the runner's tmpfs
    // input file; a 500-page scan must never occupy the worker JS heap merely
    // to reach OCRmyPDF.
    const writeSource = await this.#sourceWriter(orgId, versionId, facts).catch(
      () => null,
    );
    if (writeSource === null)
      return this.#failRun(orgId, versionId, attempts, 'source_missing');

    // Batched incremental execution (task 10b). Batch k+1 receives batch
    // k's artifact bytes, never the original again; redo mode therefore only
    // touches the newly selected pages. Every successful batch is first
    // written as a versioned encrypted checkpoint object and then committed
    // through the integration definer (outcomes + chunks + artifact pointer +
    // exact progress in one transaction). Superseded checkpoint objects are
    // deliberate garbage for the task-14 retention lane.
    // After every commit the durable encrypted checkpoint is the authoritative
    // next input. Streaming it back for the next batch avoids carrying a
    // full-document JS buffer through the OCR child and makes the batch chain
    // exactly the committed artifact chain, including after a crash/resume.
    let writeBatchInput = writeSource;
    let latestCheckpointObjectId: string | null = null;
    let finalArtifact: Uint8Array | null = null;
    let integratedCount = selected.length - remaining.length;
    let ocrDurationMs = 0;
    let measuredPages = 0;
    const measuredConfidences: number[] = [];
    const throttle = new OcrProgressThrottle({
      intervalMs: this.#progressIntervalMs,
      now: this.#now,
      write: async (done) => {
        await this.#progress(orgId, versionId, done);
      },
    });

    for (
      let offset = 0;
      offset < remaining.length;
      offset += this.#batchPages
    ) {
      const batch = remaining.slice(offset, offset + this.#batchPages);
      const checkpointObjectId = randomUUID();
      let checkpoint: Uint8Array | undefined;
      const completedBeforeBatch = integratedCount;
      const batchStartedAt = this.#now();
      const run = this.deps.runner.run({
        writeInput: writeBatchInput,
        pages: batch,
        sink: {
          storeArtifact: async (bytes) => {
            checkpoint = bytes;
            await this.#storeArtifact(
              orgId,
              versionId,
              facts,
              checkpointObjectId,
              bytes,
            );
          },
        },
        onProgress: (done) =>
          throttle.report(
            Math.min(selected.length, completedBeforeBatch + done),
          ),
      });
      const result = await run;
      ocrDurationMs += Math.max(0, this.#now() - batchStartedAt);

      if (result.outcome === 'failed') {
        await throttle.flush().catch(() => undefined);
        return this.#failRun(
          orgId,
          versionId,
          attempts,
          result.detail,
          result.classification,
        );
      }
      const artifact = checkpoint as Uint8Array | undefined;
      if (!artifact) {
        await throttle.flush().catch(() => undefined);
        return this.#failRun(orgId, versionId, attempts, 'artifact_missing');
      }

      // Per-batch pre-integration boundary: deletion stops before this batch's
      // checkpoint attaches. Earlier committed batches remain durable facts.
      const lateFacts = await this.#facts(orgId, versionId);
      if (!lateFacts.found || lateFacts.documentDeleted === true)
        return 'complete';

      const integration = await integrateOcrResult(
        { database: this.deps.database },
        {
          orgId,
          versionId,
          artifact,
          pages: result.pages.map((page) => ({
            page: page.page,
            outcome: page.outcome,
            confidence: page.confidence,
          })),
          artifactObjectId: checkpointObjectId,
          // When no cap-excluded terminal integration needs the bytes again,
          // pdfjs may consume the only JS copy. Later batches stream the
          // committed encrypted checkpoint instead of retaining this buffer.
          artifactTransferable: excluded.length === 0,
        },
      );
      if (!integration.integrated) return 'complete';
      integratedCount += batch.length;
      measuredPages += result.pages.length;
      for (const page of result.pages)
        if (typeof page.confidence === 'number')
          measuredConfidences.push(page.confidence);
      latestCheckpointObjectId = checkpointObjectId;
      if (excluded.length > 0) finalArtifact = artifact;
      writeBatchInput = this.#checkpointWriter(
        orgId,
        versionId,
        facts,
        checkpointObjectId,
      );
      await throttle.flush().catch(() => undefined);
    }

    // Cap-excluded pages are orchestration outcomes, not driver work. Record
    // them against the final checkpoint after the batch loop so the terminal
    // done_partial state has the same atomic outcome/chunk/artifact commit.
    if (excluded.length > 0) {
      const lateFacts = await this.#facts(orgId, versionId);
      if (!lateFacts.found || lateFacts.documentDeleted === true)
        return 'complete';
      const integration = await integrateOcrResult(
        { database: this.deps.database },
        {
          orgId,
          versionId,
          artifact:
            finalArtifact ??
            (await this.#readCheckpointBytes(
              orgId,
              versionId,
              facts,
              latestCheckpointObjectId,
            )),
          pages: excluded.map((page) => ({
            page,
            outcome: 'not_read',
            confidence: null,
          })),
          artifactObjectId:
            latestCheckpointObjectId ??
            (typeof facts.artifactObjectId === 'string' &&
            remaining.length === 0
              ? facts.artifactObjectId
              : null),
        },
      );
      if (!integration.integrated) return 'complete';
    }

    await throttle.flush().catch(() => undefined);
    this.#metrics.recordOcrRun({
      pages: measuredPages,
      durationMs: ocrDurationMs,
      confidences: measuredConfidences,
    });
    const finished = await this.#finish(
      orgId,
      versionId,
      excluded.length > 0 ? 'done_partial' : 'done',
      null,
    );
    void finished;
    return 'complete';
  }

  async #failRun(
    orgId: string,
    versionId: string,
    attempts: number,
    detail: string,
    classification: 'environmental' | 'corrupt_input' = 'environmental',
  ): Promise<CleanupOutcome> {
    // Corrupt input never retries; environmental retries are bounded by the
    // SQL-side attempt count — the throw below is the BullMQ retry signal.
    if (classification === 'corrupt_input' || attempts >= this.#maxAttempts) {
      await this.#finish(orgId, versionId, 'failed', detail);
      return 'complete';
    }
    throw new Error('Job execution failed');
  }

  async #facts(orgId: string, versionId: string): Promise<OcrFacts> {
    const read = await this.deps.database.withTenant({ orgId }, (tx) =>
      this.#queryJson(tx, 'SELECT ops.document_ocr_facts($1,$2) AS r', [
        orgId,
        versionId,
      ]),
    );
    return (read as OcrFacts | null) ?? { found: false };
  }

  async #markWaiting(orgId: string, versionId: string): Promise<void> {
    await this.deps.database.withTenant({ orgId }, (tx) =>
      this.#queryJson(tx, 'SELECT ops.document_ocr_wait($1,$2) AS r', [
        orgId,
        versionId,
      ]),
    );
  }

  async #begin(
    orgId: string,
    versionId: string,
  ): Promise<{ begun: boolean; attempts?: number }> {
    const read = await this.deps.database.withTenant({ orgId }, (tx) =>
      this.#queryJson(tx, 'SELECT ops.document_ocr_begin($1,$2) AS r', [
        orgId,
        versionId,
      ]),
    );
    return (
      (read as { begun: boolean; attempts?: number } | null) ?? {
        begun: false,
      }
    );
  }

  async #progress(orgId: string, versionId: string, done: number) {
    await this.deps.database.withTenant({ orgId }, (tx) =>
      this.#queryJson(tx, 'SELECT ops.document_ocr_progress($1,$2,$3) AS r', [
        orgId,
        versionId,
        done,
      ]),
    );
  }

  async #finish(
    orgId: string,
    versionId: string,
    state: 'done' | 'done_partial' | 'failed',
    reason: string | null,
  ) {
    return this.deps.database.withTenant({ orgId }, (tx) =>
      this.#queryJson(tx, 'SELECT ops.document_ocr_finish($1,$2,$3,$4) AS r', [
        orgId,
        versionId,
        state,
        reason,
      ]),
    );
  }

  async #sourceWriter(
    orgId: string,
    versionId: string,
    facts: OcrFacts,
  ): Promise<(path: string) => Promise<void>> {
    const documentId = facts.documentId;
    if (!documentId) throw new Error('source_missing');
    // Resume input precedence: once a batch checkpoint has committed, the next
    // execution continues from that artifact rather than the original/converted
    // source. This is the incremental chain the reviewer-mandated design rests
    // on; the original object itself is never mutated.
    const checkpointObjectId =
      typeof facts.artifactObjectId === 'string'
        ? facts.artifactObjectId
        : null;
    const useConverted =
      checkpointObjectId === null &&
      typeof facts.convertedPdfObjectId === 'string';
    const objectId =
      checkpointObjectId ??
      (useConverted ? (facts.convertedPdfObjectId as string) : versionId);
    const key =
      checkpointObjectId !== null
        ? ocrArtifactObjectKey({
            orgId,
            documentId,
            versionId,
            objectId: checkpointObjectId,
          })
        : useConverted
          ? `active/${orgId}/${documentId}/${versionId}/converted-pdf/${objectId}`
          : (facts.objectKey ??
            `active/${orgId}/${documentId}/${versionId}/original/${versionId}`);
    if (!key) throw new Error('source_missing');
    if ((await this.deps.storage.head(key)) === null)
      throw new Error('source_missing');
    return async (path) => {
      await this.deps.database.withTenant({ orgId }, async (tx) => {
        const dek = await this.deps.keys.getOrCreateDek(tx, orgId);
        const opened = await this.deps.encrypted.openActive({
          key,
          orgId,
          objectId,
          dekId: dek.dekId,
          dek: dek.dek,
        });
        await pipeline(opened.stream, createWriteStream(path, { mode: 0o600 }));
      });
    };
  }

  #checkpointWriter(
    orgId: string,
    versionId: string,
    facts: OcrFacts,
    objectId: string,
  ): (path: string) => Promise<void> {
    const documentId = facts.documentId;
    if (!documentId) throw new Error('artifact_missing');
    const key = ocrArtifactObjectKey({
      orgId,
      documentId,
      versionId,
      objectId,
    });
    return async (path) => {
      await this.deps.database.withTenant({ orgId }, async (tx) => {
        const dek = await this.deps.keys.getOrCreateDek(tx, orgId);
        const opened = await this.deps.encrypted.openActive({
          key,
          orgId,
          objectId,
          dekId: dek.dekId,
          dek: dek.dek,
        });
        await pipeline(opened.stream, createWriteStream(path, { mode: 0o600 }));
      });
    };
  }

  async #readCheckpointBytes(
    orgId: string,
    versionId: string,
    facts: OcrFacts,
    objectIdOverride?: string | null,
  ): Promise<Uint8Array> {
    const documentId = facts.documentId;
    const objectId =
      objectIdOverride ??
      (typeof facts.artifactObjectId === 'string'
        ? facts.artifactObjectId
        : null);
    if (!documentId || !objectId) throw new Error('artifact_missing');
    const key = ocrArtifactObjectKey({
      orgId,
      documentId,
      versionId,
      objectId,
    });
    return this.deps.database.withTenant({ orgId }, async (tx) => {
      const dek = await this.deps.keys.getOrCreateDek(tx, orgId);
      return this.deps.encrypted.readActive({
        key,
        orgId,
        objectId,
        dekId: dek.dekId,
        dek: dek.dek,
      });
    });
  }

  async #storeArtifact(
    orgId: string,
    versionId: string,
    facts: OcrFacts,
    objectId: string,
    plaintext: Uint8Array,
  ): Promise<void> {
    const documentId = facts.documentId;
    if (!documentId) throw new Error('artifact_store_failed');
    const key = ocrArtifactObjectKey({
      orgId,
      documentId,
      versionId,
      objectId,
    });
    await this.deps.database.withTenant({ orgId }, async (tx) => {
      const dek = await this.deps.keys.getOrCreateDek(tx, orgId);
      await this.deps.encrypted.writeActive({
        key,
        orgId,
        objectId,
        dekId: dek.dekId,
        dek: dek.dek,
        plaintext,
        plaintextLength: plaintext.length,
      });
    });
  }

  async #queryJson(
    tx: TenantSession,
    text: string,
    values: unknown[],
  ): Promise<unknown> {
    const { client } = requireSession(tx);
    const result = await client.query(text, values);
    return (result.rows[0] as { r: unknown } | undefined)?.r ?? null;
  }
}
