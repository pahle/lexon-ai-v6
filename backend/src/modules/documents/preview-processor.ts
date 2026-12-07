import { randomUUID } from 'node:crypto';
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
import type { LibreOfficeConversionPort } from './pipeline/libreoffice-client.js';
import { getDocumentMetrics, DocumentMetrics } from './document-metrics.js';

/** F7.1 task 11 — the DOCX preview rendition job (design spec §4.4). Runs as
 * a cleanup-work job on the doc-convert lane:
 *
 * 1. Re-reads state and stops at the boundary for a deleted document — at
 *    job start AND again after the conversion returns, so a document
 *    deleted mid-conversion stores nothing and never moves the machine.
 * 2. Guards the media type a second time in the job (the SQL trigger
 *    definer is the first): the rendition exists for DOCX only — PDFs are
 *    read directly, images read through their converted PDF.
 * 3. Sends the decrypted original bytes to the LibreOffice sandbox through
 *    the task-7 conversion port. busy is a WAIT, not a failure — the job
 *    re-enters pending without holding a worker slot and the state machine
 *    never moves. Every other non-success is terminal immediately
 *    (§4.4: the same bytes would fail the same way and the document is
 *    fully readable without the rendition, so automatic retry has no
 *    value): conversion_failed / conversion_timeout /
 *    conversion_unavailable / source_missing, recorded through the fixed
 *    reason vocabulary — never error text.
 * 4. On success the returned PDF is encrypted as the version's own
 *    rendition object (decision 12) and the finish definer attaches it in
 *    one transition. Decision 13: the rendition is a viewing copy only —
 *    nothing in this job extracts, chunks, or indexes its text.
 *
 * Retry is a human action: the editor retry route (task 12) calls the
 * requeue definer and enqueues a generation-distinct deterministic job id;
 * this processor only ever executes against the preparing state. */

const DOCX_MEDIA_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export interface PreviewProcessorDeps {
  database: TenantDatabase;
  storage: StoragePort;
  encrypted: EncryptedObjectStorage;
  keys: OrganizationKeyProvider;
  conversion: LibreOfficeConversionPort;
  metrics?: DocumentMetrics;
}

export function previewRenditionObjectKey(input: {
  orgId: string;
  documentId: string;
  versionId: string;
  objectId: string;
}): string {
  return `active/${input.orgId}/${input.documentId}/${input.versionId}/preview-rendition/${input.objectId}`;
}

interface PreviewFacts {
  found: boolean;
  documentId?: string;
  status?: string;
  mediaType?: string;
  state?: string;
  objectKey?: string | null;
  renditionObjectId?: string | null;
  documentDeleted?: boolean;
}

type CleanupOutcome =
  'complete' | 'pending' | Readonly<{ kind: 'pending'; retryAtMs: number }>;

export class PreviewProcessor {
  readonly #metrics: DocumentMetrics;

  constructor(private readonly deps: PreviewProcessorDeps) {
    this.#metrics = deps.metrics ?? getDocumentMetrics();
  }

  async execute(job: JobEnvelope): Promise<CleanupOutcome> {
    if (job.type !== 'document.preview.v1') throw new Error('Invalid job');
    const orgId = job.ctx.orgId;
    const versionId = job.payload.documentVersionId;

    const facts = await this.#facts(orgId, versionId);
    // Boundary stops: a missing/terminal version or a deleted document ends
    // the job silently — nothing is converted, stored, or written.
    if (!facts.found || facts.status !== 'ready') return 'complete';
    if (facts.documentDeleted === true) return 'complete';
    if (facts.state !== 'preparing') return 'complete';
    // The second media-type guard: even a version forced into preparing
    // outside the trigger path never reaches the conversion port unless it
    // is a DOCX.
    if (facts.mediaType !== DOCX_MEDIA_TYPE) return 'complete';

    // The conversion source is the version's original object — the DOCX
    // itself, never a derivation.
    const documentId = facts.documentId;
    const objectKey =
      facts.objectKey ??
      (documentId
        ? `active/${orgId}/${documentId}/${versionId}/original/${versionId}`
        : null);
    if (!documentId || !objectKey)
      return this.#failTerminal(orgId, versionId, 'source_missing');
    const plaintext = await this.deps.database
      .withTenant({ orgId }, async (tx) => {
        const dek = await this.deps.keys.getOrCreateDek(tx, orgId);
        return this.deps.encrypted.readActive({
          key: objectKey,
          orgId,
          objectId: versionId,
          dekId: dek.dekId,
          dek: dek.dek,
        });
      })
      .catch(() => null);
    if (plaintext === null)
      return this.#failTerminal(orgId, versionId, 'source_missing');

    let outcome:
      | { status: 'converted'; pdf: Uint8Array }
      | { status: 'busy' }
      | { status: 'timeout' }
      | { status: 'conversion_failed' };
    const conversionStarted = Date.now();
    try {
      outcome = await this.deps.conversion.convertToPdf(plaintext);
      this.#metrics.recordConversion({
        kind: 'preview',
        durationMs: Date.now() - conversionStarted,
      });
    } catch {
      this.#metrics.recordConversionFailure({
        kind: 'preview',
        reason: 'conversion_unavailable',
      });
      // Transport and protocol failures — the sandbox never produced a
      // verdict for these bytes. Terminal with the environmental reason;
      // the editor retry is the recovery path.
      return this.#failTerminal(orgId, versionId, 'conversion_unavailable');
    }

    // busy is a wait: the sandbox queue is full, so the job re-enters
    // pending — the worker slot is released and the state machine stays
    // preparing without a failure reason.
    if (outcome.status === 'busy') return 'pending';
    if (outcome.status === 'conversion_failed') {
      this.#metrics.recordConversionFailure({
        kind: 'preview',
        reason: 'conversion_failed',
      });
      return this.#failTerminal(orgId, versionId, 'conversion_failed');
    }
    if (outcome.status === 'timeout') {
      this.#metrics.recordConversionFailure({
        kind: 'preview',
        reason: 'conversion_timeout',
      });
      return this.#failTerminal(orgId, versionId, 'conversion_timeout');
    }

    // Post-conversion boundary: a document deleted while the sandbox ran
    // stops here — nothing is stored and no terminal state is written.
    const lateFacts = await this.#facts(orgId, versionId);
    if (!lateFacts.found || lateFacts.documentDeleted === true)
      return 'complete';
    if (lateFacts.state !== 'preparing') return 'complete';

    // Encrypt the rendition under the version's own kind prefix, then attach
    // it in the terminal transition. A crash between the two leaves an
    // orphaned object for the reconciliation sweep — the same ownership
    // shape as the OCR artifact.
    const renditionObjectId = randomUUID();
    const key = previewRenditionObjectKey({
      orgId,
      documentId,
      versionId,
      objectId: renditionObjectId,
    });
    await this.deps.database.withTenant({ orgId }, async (tx) => {
      const dek = await this.deps.keys.getOrCreateDek(tx, orgId);
      await this.deps.encrypted.writeActive({
        key,
        orgId,
        objectId: renditionObjectId,
        dekId: dek.dekId,
        dek: dek.dek,
        plaintext: outcome.pdf,
        plaintextLength: outcome.pdf.length,
      });
    });
    await this.#finish(orgId, versionId, 'ready', null, renditionObjectId);
    return 'complete';
  }

  async #failTerminal(
    orgId: string,
    versionId: string,
    reason:
      | 'conversion_failed'
      | 'conversion_timeout'
      | 'conversion_unavailable'
      | 'source_missing',
  ): Promise<CleanupOutcome> {
    await this.#finish(orgId, versionId, 'unavailable', reason, null);
    return 'complete';
  }

  async #facts(orgId: string, versionId: string): Promise<PreviewFacts> {
    const read = await this.deps.database.withTenant({ orgId }, (tx) =>
      this.#queryJson(tx, 'SELECT ops.document_preview_facts($1,$2) AS r', [
        orgId,
        versionId,
      ]),
    );
    return (read as PreviewFacts | null) ?? { found: false };
  }

  async #finish(
    orgId: string,
    versionId: string,
    state: 'ready' | 'unavailable',
    reason: string | null,
    renditionObjectId: string | null,
  ) {
    return this.deps.database.withTenant({ orgId }, (tx) =>
      this.#queryJson(
        tx,
        'SELECT ops.document_preview_finish($1,$2,$3,$4,$5) AS r',
        [orgId, versionId, state, reason, renditionObjectId],
      ),
    );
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
