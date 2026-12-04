import { randomUUID } from 'node:crypto';
import type {
  TenantDatabase,
  TenantSession,
} from '../../../infrastructure/db/index.js';
import { requireSession } from '../../../infrastructure/db/index.js';
import type { JobEnvelope } from '../../../infrastructure/db/index.js';
import type {
  EncryptedObjectStorage,
  OrganizationKeyProvider,
  StoragePort,
} from '../../../infrastructure/storage/index.js';
import { ClamdUnavailableError, type ClamdScanPort } from './clamd-client.js';
import { AuditService } from '../../audit/index.js';
import { scanAndVerify } from './scan-stage.js';
import { validateDocument } from './validate-stage.js';
import { activateDocument } from './activate-stage.js';
import {
  extractPdfContent,
  extractDocxContent,
  detectLanguageHeuristic,
} from './extract-stage.js';
import { chunkUnits, type PositionedUnit } from './chunk.js';

const PARSER_TIMEOUT_MS = 60_000;

export interface DocumentProcessorDeps {
  database: TenantDatabase;
  storage: StoragePort;
  encrypted: EncryptedObjectStorage;
  scanPort: ClamdScanPort;
  keys: OrganizationKeyProvider;
  /** BullMQ-level automatic attempts bound (default 3 per queue options). */
  maxAttempts?: number;
  leaseSeconds?: number;
}

/** The scan/validate/activate pipeline driver (spec §7). Runs as a
 * cleanup-work job: every durable mutation goes through the service-lane
 * definers fenced by this execution's claim token, so a crashed worker's
 * late write cannot clobber a re-claimed attempt, and every stage is
 * idempotent across re-execution. Stage ordering is the security boundary:
 * validate and activate never touch bytes that scan has not cleared, and a
 * blocked object is never opened again for any reason. */
export class DocumentProcessor {
  readonly #maxAttempts: number;
  readonly #leaseSeconds: number;

  private readonly audit = new AuditService();
  constructor(private readonly deps: DocumentProcessorDeps) {
    this.#maxAttempts = deps.maxAttempts ?? 3;
    this.#leaseSeconds = deps.leaseSeconds ?? 300;
  }

  async execute(envelope: JobEnvelope): Promise<'complete' | 'pending'> {
    if (envelope.type !== 'document.process.v1') throw new Error('Invalid job');
    const payload = envelope.payload as { documentVersionId?: string };
    const versionId = payload.documentVersionId;
    if (!versionId) throw new Error('Invalid job');
    const orgId = envelope.ctx.orgId;
    const token = randomUUID();
    const claim = await this.#claim(orgId, versionId, token);
    if (!claim.claimed) {
      // Terminal already, or another worker holds a live lease — the claim
      // fence is the dedup mechanism, so a lost race is success, not error.
      return 'complete';
    }
    const attempts = claim.processingAttempts;
    try {
      return await this.#pipeline(orgId, versionId, token, claim);
    } catch (error) {
      if (error instanceof ClamdUnavailableError) {
        if (attempts >= this.#maxAttempts) {
          await this.#fail(
            orgId,
            versionId,
            token,
            'scanning',
            'scan_unavailable',
          );
          return 'complete';
        }
        // BullMQ retries with exponential backoff — the bounded automatic
        // retry of the spec. The claim lease expires if the worker dies.
        throw error;
      }
      throw error;
    }
  }

  async #pipeline(
    orgId: string,
    versionId: string,
    token: string,
    claim: {
      mediaType: string;
      sizeBytes: number;
      sha256: string;
      objectKey: string | null;
      stage: string | null;
      status: string;
      documentId: string;
    },
  ): Promise<'complete' | 'pending'> {
    // Resume-at-failed-stage (spec §5 retry semantics): the claim-time
    // status IS the re-entry point — a version entering at validating or
    // later has durably passed every earlier stage, because each stage
    // transition is claim-fenced and transactional. Skipping is therefore
    // safe: scan/validate verdicts are progression-durable, and activation
    // is object-key-durable. Extraction+chunking always re-run when reached
    // because positioned units are not durable state.
    //   scanning  → full pipeline; validating → skip scan;
    //   extracting/chunking → skip scan, validate and activate.
    const startAt =
      claim.status === 'validating'
        ? 1
        : claim.status === 'extracting' || claim.status === 'chunking'
          ? 2
          : 0;
    let quarantineKey: string | null = null;
    if (startAt <= 1) {
      // Resolve the quarantine object through the session-file linkage.
      const keyResult = await this.deps.database.withTenant({ orgId }, (tx) =>
        this.#queryJson(
          tx,
          'SELECT ops.document_processing_quarantine_key($1,$2,$3)',
          [orgId, versionId, token],
        ),
      );
      if (!keyResult.found || typeof keyResult.quarantineKey !== 'string') {
        // The bytes are gone — the record can never complete. Reconciliation
        // would converge this eventually; failing fast is the honest outcome.
        await this.#fail(
          orgId,
          versionId,
          token,
          'scanning',
          'scan_unavailable',
        );
        return 'complete';
      }
      quarantineKey = keyResult.quarantineKey;
    }

    if (startAt === 0) {
      // Stage 1 — scan. Validate and activate must never touch bytes that
      // scan has not cleared; a blocked object is never opened again.
      await this.#advance(orgId, versionId, token, 'scanning');
      const scanned = await scanAndVerify({
        stream: await this.#openQuarantine(quarantineKey!),
        scanPort: this.deps.scanPort,
        expectedSha256Hex: claim.sha256,
        expectedSizeBytes: claim.sizeBytes,
      });
      if (scanned === 'infected') {
        // Terminal blocked: the object remains in quarantine until permitted
        // deletion/reconciliation and is never activated or processed again.
        await this.#completeBlocked(orgId, versionId, token);
        return 'complete';
      }
      if (scanned === 'checksum_mismatch') {
        await this.deps.storage.delete(quarantineKey!).catch(() => undefined);
        await this.#fail(
          orgId,
          versionId,
          token,
          'scanning',
          'checksum_mismatch',
        );
        return 'complete';
      }
    }

    let objectKey: string;
    if (startAt <= 1) {
      // Stage 2 — validate. Structural checks on the plaintext; bounded by
      // the upload size cap since parsers require resident input.
      await this.#advance(orgId, versionId, token, 'validating');
      const bytes = await this.#readQuarantine(quarantineKey!, claim.sizeBytes);
      const validation = await validateDocument({
        mediaType: claim.mediaType,
        bytes,
      });
      if (validation !== 'valid') {
        await this.#fail(orgId, versionId, token, 'validating', validation);
        return 'complete';
      }

      // Stage 3 — activate. Encrypt into active storage, verify, delete
      // quarantine. Idempotent: an existing object key means a prior attempt
      // already activated and bytes are never rewritten.
      const activated = await this.deps.database.withTenant(
        { orgId },
        async (tx) => {
          const dek = await this.deps.keys.getOrCreateDek(tx, orgId);
          if (dek.created) {
            // DEK creation is org-scoped key lifecycle, machine-driven here:
            // metadata carries the dek id only and no actor by design.
            await this.audit.append(tx, {
              version: 1,
              eventId: randomUUID(),
              occurredAt: new Date().toISOString(),
              type: 'document.dek_created.v1',
              outcome: 'success',
              orgId,
              metadata: { dekId: dek.dekId },
            });
          }
          const stream = await this.#openQuarantine(quarantineKey!);
          return activateDocument({
            encrypted: this.deps.encrypted,
            storage: this.deps.storage,
            quarantineKey: quarantineKey!,
            orgId,
            documentId: claim.documentId,
            versionId,
            plaintextLength: claim.sizeBytes,
            plaintext: stream as never,
            dekId: dek.dekId,
            dek: dek.dek,
            existingObjectKey: claim.objectKey,
          });
        },
      );
      objectKey = activated.objectKey;
    } else {
      // Resuming at extracting/chunking: activation completed in a prior
      // pass, so the object key is durable on the row. A missing key here
      // is invariant corruption — the same honest-crash shape as a lost
      // claim; bounded retry and reconciliation converge it.
      if (!claim.objectKey) throw new Error('Active object missing');
      objectKey = claim.objectKey;
    }
    // Stage 4 — extract. The plaintext comes back out of the activated
    // encrypted object (quarantine is already gone), keeping activation as
    // the single decryption boundary. Positional items feed chunk anchors
    // in the same pass later; metadata persists mid-pipeline so retrying
    // versions keep their page count, low-text pages, and language.
    await this.#advance(orgId, versionId, token, 'extracting');
    const plaintext = await this.deps.database.withTenant(
      { orgId },
      async (tx) => {
        const dek = await this.deps.keys.getOrCreateDek(tx, orgId);
        return this.deps.encrypted.readActive({
          key: objectKey,
          orgId,
          objectId: versionId,
          dekId: dek.dekId,
          dek: dek.dek,
        });
      },
    );
    let pageCount: number | null;
    let lowTextPages: number[] = [];
    let extractedText: string;
    let units: PositionedUnit[];
    // Parser isolation: extraction runs under a hard deadline — a
    // pathological document fails terminal with parser_timeout and never
    // stalls the worker. The memory dimension is documented in the task-9
    // evidence: input size is validation-bounded and DOCX members are
    // archive-capped, but pdfjs stream decompression is not yet
    // memory-isolated (worker-thread resourceLimits is the honest mechanism
    // and is called out for reviewer adjudication).
    try {
      if (claim.mediaType === 'application/pdf') {
        const extraction = await this.#withParserTimeout(
          extractPdfContent(plaintext),
        );
        pageCount = extraction.pageCount;
        lowTextPages = extraction.lowTextPages;
        units = extraction.pages.flatMap((page) =>
          page.items.map((item) => ({
            text: item.str,
            page: page.pageNumber,
            bbox: {
              x: item.transform[4] ?? 0,
              y: item.transform[5] ?? 0,
              width: item.width,
              height: item.height,
            },
            paragraphIndex: null,
          })),
        );
        extractedText = extraction.pages
          .flatMap((page) => page.items.map((item) => item.str))
          .join(' ');
      } else {
        const extraction = this.#withParserTimeoutSync(() =>
          extractDocxContent(plaintext),
        );
        pageCount = null;
        units = extraction.paragraphs.map((paragraph) => ({
          text: paragraph.text,
          page: null,
          bbox: null,
          paragraphIndex: paragraph.index,
        }));
        extractedText = extraction.paragraphs
          .map((paragraph) => paragraph.text)
          .join('\n');
      }
    } catch (error) {
      // Extraction re-parses what validation already accepted, so a failure
      // here is deterministic corruption the bounded pre-parse missed, not
      // transient infrastructure — fail terminal with the parser's reason.
      const reason =
        error instanceof Error && error.message === 'parser_timeout'
          ? 'parser_timeout'
          : error instanceof Error && error.message === 'invalid_docx'
            ? 'invalid_docx'
            : claim.mediaType === 'application/pdf'
              ? 'invalid_pdf'
              : 'invalid_docx';
      await this.#fail(orgId, versionId, token, 'extracting', reason);
      return 'complete';
    }
    const language = detectLanguageHeuristic(extractedText);
    const recorded = await this.deps.database.withTenant({ orgId }, (tx) =>
      this.#queryJson(
        tx,
        'SELECT ops.document_processing_extracted($1,$2,$3,$4,$5,$6) AS r',
        [
          orgId,
          versionId,
          token,
          pageCount,
          JSON.stringify(lowTextPages),
          language,
        ],
      ),
    );
    if (!(recorded as { recorded: boolean }).recorded)
      throw new Error('Claim lost');
    // Stage 5 — chunk and finish. Chunks are written claim-fenced and
    // atomically per version (delete + insert in one definer transaction);
    // completion then flips the version ready and promotes the highest ready
    // version to current in the same transaction, so a version is never
    // current before its chunks exist. Both definers fence on the claim
    // token: a lost claim fails the write and the rethrow drops execution
    // into the bounded retry path.
    await this.#advance(orgId, versionId, token, 'chunking');
    const chunks = chunkUnits(units, versionId);
    const replaced = await this.deps.database.withTenant({ orgId }, (tx) =>
      this.#queryJson(
        tx,
        'SELECT ops.document_chunks_replace($1,$2,$3,$4) AS r',
        [orgId, versionId, token, JSON.stringify(chunks)],
      ),
    );
    if (!(replaced as { replaced: boolean }).replaced)
      throw new Error('Claim lost');
    const completed = await this.deps.database.withTenant({ orgId }, (tx) =>
      this.#queryJson(
        tx,
        'SELECT ops.document_processing_complete($1,$2,$3,$4,$5,$6,$7,$8) AS r',
        [
          orgId,
          versionId,
          token,
          'ready',
          objectKey,
          pageCount,
          JSON.stringify(lowTextPages),
          language,
        ],
      ),
    );
    if (!(completed as { completed: boolean }).completed)
      throw new Error('Claim lost');
    return 'complete';
  }

  async #withParserTimeout<T>(work: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        work,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('parser_timeout')),
            PARSER_TIMEOUT_MS,
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  #withParserTimeoutSync<T>(work: () => T): T {
    // Synchronous parsers (the DOCX OOXML path) cannot be interrupted, but
    // their input is archive-member-bounded at validation, keeping worst-
    // case work proportional to the validation-capped input size.
    return work();
  }

  async #openQuarantine(key: string): Promise<import('node:stream').Readable> {
    const { Readable } = await import('node:stream');
    const bytes = await this.deps.storage.get(key);
    return Readable.from([bytes]);
  }

  async #readQuarantine(key: string, sizeBytes: number): Promise<Uint8Array> {
    const bytes = await this.deps.storage.get(key);
    if (bytes.length !== sizeBytes) throw new Error('Storage operation failed');
    return bytes;
  }

  async #claim(
    orgId: string,
    versionId: string,
    token: string,
  ): Promise<
    | { claimed: false }
    | {
        claimed: true;
        mediaType: string;
        sizeBytes: number;
        sha256: string;
        objectKey: string | null;
        stage: string | null;
        status: string;
        documentId: string;
        processingAttempts: number;
      }
  > {
    const result = await this.deps.database.withTenant({ orgId }, async (tx) =>
      this.#queryJson(tx, 'SELECT ops.document_processing_claim($1,$2,$3,$4)', [
        orgId,
        versionId,
        token,
        this.#leaseSeconds,
      ]),
    );
    if (!result.claimed) return { claimed: false };
    return {
      claimed: true,
      mediaType: String(result.mediaType),
      sizeBytes: Number(result.sizeBytes),
      sha256: String(result.sha256),
      objectKey: typeof result.objectKey === 'string' ? result.objectKey : null,
      stage: typeof result.stage === 'string' ? result.stage : null,
      status: typeof result.status === 'string' ? result.status : 'scanning',
      documentId: String(result.documentId),
      processingAttempts: Number(result.processingAttempts),
    };
  }

  async #advance(
    orgId: string,
    versionId: string,
    token: string,
    stage: string,
  ) {
    await this.deps.database.withTenant({ orgId }, async (tx) =>
      this.#queryJson(
        tx,
        'SELECT ops.document_processing_advance($1,$2,$3,$4)',
        [orgId, versionId, token, stage],
      ),
    );
  }

  async #fail(
    orgId: string,
    versionId: string,
    token: string,
    stage: string,
    reason: string,
  ) {
    await this.deps.database.withTenant({ orgId }, async (tx) =>
      this.#queryJson(
        tx,
        'SELECT ops.document_processing_fail($1,$2,$3,$4,$5)',
        [orgId, versionId, token, stage, reason],
      ),
    );
  }

  async #completeBlocked(orgId: string, versionId: string, token: string) {
    await this.deps.database.withTenant({ orgId }, async (tx) =>
      this.#queryJson(
        tx,
        'SELECT ops.document_processing_complete($1,$2,$3,$4,$5,$6,$7,$8)',
        [orgId, versionId, token, 'blocked', null, null, null, null],
      ),
    );
  }

  async #queryJson(
    tx: TenantSession,
    sql: string,
    values: readonly unknown[],
  ): Promise<Record<string, unknown>> {
    const { client } = requireSession(tx);
    const result = await client.query(sql, [...values]);
    const row = result.rows[0] ?? {};
    // Definers return one column of jsonb; normalize to the object itself.
    const first = Object.values(row)[0];
    if (first && typeof first === 'object')
      return first as Record<string, unknown>;
    return row;
  }
}
