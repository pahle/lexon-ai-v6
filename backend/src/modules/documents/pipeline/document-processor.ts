import { randomUUID } from 'node:crypto';
import type {
  TenantDatabase,
  TenantSession,
} from '../../../infrastructure/db/index.js';
import { requireSession } from '../../../infrastructure/db/index.js';
import type { OutboxRepository } from '../../../infrastructure/db/index.js';
import {
  documentOcrJobId,
  documentPreviewJobId,
} from '../../../infrastructure/db/index.js';
import type { JobEnvelope } from '../../../infrastructure/db/index.js';
import type {
  EncryptedObjectStorage,
  OrganizationKeyProvider,
  StoragePort,
} from '../../../infrastructure/storage/index.js';
import { OBJECT_MAGIC } from '../../../infrastructure/storage/object-format.js';
import { ClamdUnavailableError, type ClamdScanPort } from './clamd-client.js';
import { AuditService } from '../../audit/index.js';
import { scanAndVerify } from './scan-stage.js';
import {
  validateDocument,
  validatePdf,
  type ImageValidationLimits,
  DEFAULT_IMAGE_VALIDATION_LIMITS,
  type ValidationByteSource,
} from './validate-stage.js';
import { activateDocument } from './activate-stage.js';
import {
  extractPdfContent,
  extractDocxContent,
  detectLanguageHeuristic,
} from './extract-stage.js';
import { chunkUnits, type PositionedUnit } from './chunk.js';
import {
  convertedPdfObjectKey,
  ImageDecodeError,
  ImageConversionUnavailableError,
  DocPasswordProtectedError,
  DocConversionFailedError,
  DocConversionBusyError,
  type DocConversionPort,
  type ImageConversionPort,
} from './convert-stage.js';
import { LibreOfficeUnavailableError } from './libreoffice-client.js';
import { getDocumentMetrics, DocumentMetrics } from '../document-metrics.js';

const PARSER_TIMEOUT_MS = 60_000;

export interface DocumentProcessorDeps {
  database: TenantDatabase;
  storage: StoragePort;
  encrypted: EncryptedObjectStorage;
  scanPort: ClamdScanPort;
  keys: OrganizationKeyProvider;
  imageConverter?: ImageConversionPort;
  docConverter?: DocConversionPort;
  imageLimits?: ImageValidationLimits;
  imageDefaultDpi?: number;
  /** BullMQ-level automatic attempts bound (default 3 per queue options). */
  maxAttempts?: number;
  leaseSeconds?: number;
  /** Claim-renewal cadence while one execution is alive (default 60s). */
  heartbeatIntervalMs?: number;
  /** F7.1 §4.3 trigger wiring: when present, pipeline completion enqueues
   * the OCR enrichment job in the same transaction for versions with
   * low-text pages. */
  outbox?: OutboxRepository;
  /** Per-version OCR page cap (spec §4.3: 500) — the totals recorded at
   * enqueue time split into pages OCRed and pages the cap excludes. */
  ocrPageCap?: number;
  metrics?: DocumentMetrics;
}

type QuarantineAccess =
  | { readonly encrypted: false }
  | {
      readonly encrypted: true;
      readonly orgId: string;
      readonly objectId: string;
      readonly dekId: string;
      readonly dek: Uint8Array;
    };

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
  readonly #heartbeatIntervalMs: number;
  readonly #metrics: DocumentMetrics;

  private readonly audit = new AuditService();
  constructor(private readonly deps: DocumentProcessorDeps) {
    this.#maxAttempts = deps.maxAttempts ?? 3;
    this.#leaseSeconds = deps.leaseSeconds ?? 300;
    this.#heartbeatIntervalMs = deps.heartbeatIntervalMs ?? 60_000;
    this.#metrics = deps.metrics ?? getDocumentMetrics();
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
    const stopHeartbeat = this.#startHeartbeat(orgId, versionId, token);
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
        // retry of the spec. This execution is ending gracefully, so its
        // lease is no longer a crash fence: release it before rethrowing or
        // the next attempt cannot claim the row until the crash lease ages
        // out. A worker that dies before this point keeps the lease, which
        // remains the reconciliation guard.
        await this.#release(orgId, versionId, token);
        throw error;
      }
      if (error instanceof ImageConversionUnavailableError) {
        this.#metrics.recordConversionFailure({
          kind: 'image',
          reason: 'conversion_unavailable',
        });
        if (attempts >= this.#maxAttempts) {
          await this.#fail(
            orgId,
            versionId,
            token,
            'converting',
            'processing_unavailable',
          );
          return 'complete';
        }
        await this.#release(orgId, versionId, token);
        throw error;
      }
      if (
        error instanceof DocConversionFailedError ||
        error instanceof DocConversionBusyError ||
        error instanceof LibreOfficeUnavailableError
      ) {
        this.#metrics.recordConversionFailure({
          kind: 'doc',
          reason:
            error instanceof DocConversionFailedError
              ? 'conversion_failed'
              : 'conversion_unavailable',
        });
        // Decision 12: a failed DOC conversion is retryable because nothing
        // can be read without it. Busy is the retryable wait and a killed
        // conversion the retryable timeout; all three ride the bounded
        // BullMQ backoff exactly like scan_unavailable.
        if (attempts >= this.#maxAttempts) {
          await this.#fail(
            orgId,
            versionId,
            token,
            'converting',
            error instanceof DocConversionFailedError
              ? 'conversion_failed'
              : 'processing_unavailable',
          );
          return 'complete';
        }
        await this.#release(orgId, versionId, token);
        throw error;
      }
      throw error;
    } finally {
      stopHeartbeat();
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
      convertedPdfObjectId?: string | null;
      stage: string | null;
      status: string;
      documentId: string;
    },
  ): Promise<'complete' | 'pending'> {
    // Resume-at-failed-stage (spec §5 retry semantics). F7.1 inserts the
    // conversion security boundary without overloading the validating state:
    // a validating row with no converted object is original-side validation;
    // one with a converted object is converted-side validation. Every branch
    // is durable-state driven, never parser-output driven.
    const isImage =
      claim.mediaType === 'image/png' ||
      claim.mediaType === 'image/jpeg' ||
      claim.mediaType === 'image/tiff';
    const isDoc = claim.mediaType === 'application/msword';
    const needsConversion = isImage || isDoc;
    let phase: 0 | 1 | 2 | 3 | 4;
    if (claim.status === 'validating')
      phase = claim.convertedPdfObjectId ? 3 : 1;
    else if (claim.status === 'converting') phase = 2;
    else if (claim.status === 'extracting' || claim.status === 'chunking')
      phase = 4;
    else phase = 0;
    let convertedValidationRequired = phase === 3;

    let quarantineKey: string | null = null;
    let quarantineAccess: QuarantineAccess = { encrypted: false };
    if (phase <= 1) {
      const keyResult = await this.deps.database.withTenant({ orgId }, (tx) =>
        this.#queryJson(
          tx,
          'SELECT ops.document_processing_quarantine_key($1,$2,$3)',
          [orgId, versionId, token],
        ),
      );
      if (!keyResult.found || typeof keyResult.quarantineKey !== 'string') {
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
      quarantineAccess = await this.#quarantineAccess(
        quarantineKey,
        orgId,
        versionId,
      );
    }

    if (phase === 0) {
      // Stage 1 — scan. Validate and convert never touch bytes scan has not
      // cleared; a blocked object is never opened again.
      await this.#advance(orgId, versionId, token, 'scanning');
      const scanned = await scanAndVerify({
        stream: await this.#openQuarantine(quarantineKey!, quarantineAccess),
        scanPort: this.deps.scanPort,
        expectedSha256Hex: claim.sha256,
        expectedSizeBytes: claim.sizeBytes,
      });
      if (scanned === 'infected') {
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
      phase = 1;
    }

    let objectKey = claim.objectKey;
    let convertedObjectId = claim.convertedPdfObjectId ?? null;
    if (phase === 1) {
      // Stage 2 — validate the ORIGINAL before any conversion is attempted.
      // Image and OLE facts use bounded random-access header ranges rather
      // than resident whole-file decode; PDF/OOXML retain their F7 bounded
      // structural parsers because xref/central-directory formats require
      // non-sequential input.
      await this.#advance(orgId, versionId, token, 'validating');
      const validation = await validateDocument({
        mediaType: claim.mediaType,
        source: this.#quarantineValidationSource(
          quarantineKey!,
          claim.sizeBytes,
          quarantineAccess,
        ),
        imageLimits: this.deps.imageLimits ?? DEFAULT_IMAGE_VALIDATION_LIMITS,
      });
      if (validation !== 'valid') {
        await this.#fail(orgId, versionId, token, 'validating', validation);
        return 'complete';
      }

      // Activate the original exactly once. Activation is deliberately after
      // original validation and before conversion: img2pdf/LibreOffice never
      // see unvalidated bytes, and download always serves this original.
      const activated = await this.deps.database.withTenant(
        { orgId },
        async (tx) => {
          const dek = await this.deps.keys.getOrCreateDek(tx, orgId);
          if (dek.created) {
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
          const stream = await this.#openQuarantine(
            quarantineKey!,
            quarantineAccess,
          );
          const activation = await activateDocument({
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
            existingObjectKey: objectKey,
          });
          // The active key must be durable the moment activation commits:
          // quarantine is already gone, so a retry that re-enters after a
          // conversion/extraction failure would otherwise find the version
          // without object_key and the active object orphaned at an
          // unrecoverable random key. Persisting inside this transaction
          // narrows the loss window to a crash between quarantine deletion
          // and commit; reconciliation owns that residue (task 14).
          if (activation.activated) {
            // document_versions is FORCE RLS with a user-scoped policy — a
            // plain client statement here would be silently filtered in the
            // machine context. The key write must go through the definer.
            await this.#queryJson(
              tx,
              'SELECT ops.document_processing_record_activation($1,$2,$3,$4)',
              [orgId, versionId, token, activation.objectKey],
            );
          }
          return activation;
        },
      );
      objectKey = activated.objectKey;
      phase = needsConversion ? 2 : 4;
    }

    if (phase === 2) {
      if (!objectKey) throw new Error('Active object missing');
      // Stage 3 — converting. The original is already validated and active;
      // conversion output is a separate encrypted object, never a mutation of
      // the legal original.
      await this.#advance(orgId, versionId, token, 'converting');
      if (isDoc) {
        if (!this.deps.docConverter)
          throw new Error('Document conversion unavailable');
      } else if (!this.deps.imageConverter)
        throw new Error('Image conversion unavailable');
      let reusable = false;
      if (convertedObjectId) {
        const key = convertedPdfObjectKey({
          orgId,
          documentId: claim.documentId,
          versionId,
          objectId: convertedObjectId,
        });
        reusable = await this.deps.database.withTenant(
          { orgId },
          async (tx) => {
            const dek = await this.deps.keys.getOrCreateDek(tx, orgId);
            try {
              const probe = await this.deps.encrypted.readActive({
                key,
                orgId,
                objectId: convertedObjectId!,
                dekId: dek.dekId,
                dek: dek.dek,
                range: { start: 0, endInclusive: 0 },
              });
              return probe.length === 1;
            } catch {
              return false;
            }
          },
        );
      }
      // A readable existing object is the idempotent retry path: no child
      // process runs and no bytes are rewritten. A missing/corrupt object is
      // regenerated below under the same version-scoped kind prefix.
      if (!reusable) convertedObjectId = null;
      convertedValidationRequired = true;
    }

    let extractionMediaType = claim.mediaType;
    let extractionKey = objectKey;
    let extractionObjectId = versionId;
    let convertedPlaintext: Uint8Array | null = null;
    if (convertedObjectId) {
      extractionMediaType = 'application/pdf';
      extractionKey = convertedPdfObjectKey({
        orgId,
        documentId: claim.documentId,
        versionId,
        objectId: convertedObjectId,
      });
      extractionObjectId = convertedObjectId;
    }

    // Conversion and validation are split out of the phase-2 skeleton below
    // through this helper path; keeping it explicit preserves the M1 order.
    if (needsConversion && convertedValidationRequired) {
      if (!convertedObjectId) {
        const originalPlaintext = await this.#readActiveObject({
          orgId,
          key: objectKey!,
          objectId: versionId,
        });
        let conversion: { bytes: Uint8Array };
        let conversionMetadata: Record<string, unknown>;
        if (isDoc) {
          const conversionStartedAt = Date.now();
          try {
            conversion = await this.deps.docConverter!.convertDocToPdf({
              plaintext: originalPlaintext,
            });
            this.#metrics.recordConversion({
              kind: 'doc',
              durationMs: Date.now() - conversionStartedAt,
            });
          } catch (error) {
            // Password protection is proven by the OLE probe and no retry
            // can change it — the only non-retryable conversion failure.
            if (error instanceof DocPasswordProtectedError) {
              this.#metrics.recordConversionFailure({
                kind: 'doc',
                reason: 'password_protected',
              });
              await this.#fail(
                orgId,
                versionId,
                token,
                'converting',
                'password_protected',
              );
              return 'complete';
            }
            throw error;
          }
          conversionMetadata = {
            doc_conversion: { converter: 'libreoffice-sandbox' },
          };
        } else {
          const conversionStartedAt = Date.now();
          try {
            const imageConversion =
              await this.deps.imageConverter!.convertImageToPdf({
                mediaType: claim.mediaType,
                plaintext: originalPlaintext,
                defaultDpi: this.deps.imageDefaultDpi ?? 300,
              });
            conversion = imageConversion;
            this.#metrics.recordConversion({
              kind: 'image',
              durationMs: Date.now() - conversionStartedAt,
            });
            conversionMetadata = {
              image_conversion: {
                dpi_default: imageConversion.dpiDefault,
                dpi_fallback_used: imageConversion.dpiFallbackUsed,
                frame_count: imageConversion.frames,
              },
            };
          } catch (error) {
            if (error instanceof ImageDecodeError) {
              this.#metrics.recordConversionFailure({
                kind: 'image',
                reason: 'image_decode_failed',
              });
              await this.#fail(
                orgId,
                versionId,
                token,
                'converting',
                'image_decode_failed',
              );
              return 'complete';
            }
            throw error;
          }
        }
        convertedObjectId = randomUUID();
        const convertedKey = convertedPdfObjectKey({
          orgId,
          documentId: claim.documentId,
          versionId,
          objectId: convertedObjectId,
        });
        await this.deps.database.withTenant({ orgId }, async (tx) => {
          const dek = await this.deps.keys.getOrCreateDek(tx, orgId);
          await this.deps.encrypted.writeActive({
            key: convertedKey,
            orgId,
            objectId: convertedObjectId!,
            plaintextLength: conversion.bytes.length,
            plaintext: conversion.bytes,
            dekId: dek.dekId,
            dek: dek.dek,
          });
          const probe = await this.deps.encrypted.readActive({
            key: convertedKey,
            orgId,
            objectId: convertedObjectId!,
            dekId: dek.dekId,
            dek: dek.dek,
            range: { start: 0, endInclusive: 0 },
          });
          if (probe.length !== 1)
            throw new Error('Encrypted object access failed');
        });
        const metadata = conversionMetadata;
        const recorded = await this.deps.database.withTenant({ orgId }, (tx) =>
          this.#queryJson(
            tx,
            'SELECT ops.document_processing_converted($1,$2,$3,$4,$5) AS r',
            [
              orgId,
              versionId,
              token,
              convertedObjectId,
              JSON.stringify(metadata),
            ],
          ),
        );
        if (!(recorded as { converted: boolean }).converted)
          throw new Error('Claim lost');
        convertedPlaintext = conversion.bytes;
      }

      // Stage 4 — validate the CONVERTED PDF. This is a second validation of
      // a different object; it can never weaken the original-side boundary.
      await this.#advance(orgId, versionId, token, 'validating');
      const convertedKey = convertedPdfObjectKey({
        orgId,
        documentId: claim.documentId,
        versionId,
        objectId: convertedObjectId,
      });
      convertedPlaintext =
        convertedPlaintext ??
        (await this.#readActiveObject({
          orgId,
          key: convertedKey,
          objectId: convertedObjectId,
        }));
      // pdfjs may detach the transferrable it parses; validate an owned copy so
      // extraction still reads the converted bytes exactly once.
      const convertedValidation = await validatePdf(convertedPlaintext.slice());
      if (convertedValidation !== 'valid') {
        await this.#fail(
          orgId,
          versionId,
          token,
          'validating',
          convertedValidation,
        );
        return 'complete';
      }
      extractionMediaType = 'application/pdf';
      extractionKey = convertedKey;
      extractionObjectId = convertedObjectId;
    }

    if (!extractionKey) throw new Error('Active object missing');
    // Stage 5 — extract. Images reach this point only as their validated
    // converted PDF; PDF/DOCX retain the F7 original extraction path.
    await this.#advance(orgId, versionId, token, 'extracting');
    const plaintext =
      convertedPlaintext ??
      (await this.#readActiveObject({
        orgId,
        key: extractionKey,
        objectId: extractionObjectId,
      }));
    let pageCount: number | null;
    let lowTextPages: number[] = [];
    let extractedText: string;
    let units: PositionedUnit[];
    try {
      if (extractionMediaType === 'application/pdf') {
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
      const reason =
        error instanceof Error && error.message === 'parser_timeout'
          ? 'parser_timeout'
          : error instanceof Error && error.message === 'invalid_docx'
            ? 'invalid_docx'
            : extractionMediaType === 'application/pdf'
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
    // Stage 6 — chunk and finish. Chunks are written claim-fenced and
    // atomically per version; completion then flips the version ready.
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
    const completed = await this.deps.database.withTenant(
      { orgId },
      async (tx) => {
        const result = await this.#queryJson(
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
        );
        // F7.1 §4.3 trigger: a version completing with low-text pages
        // enqueues exactly one OCR job in the SAME transaction that flips it
        // ready — the state transition and the outbox row are atomic, so a
        // crash can never leave one without the other. The deterministic job
        // id makes a re-executed pipeline converge on the same row. Versions
        // without low-text pages simply keep ocr_state=not_needed.
        if (
          (result as { completed: boolean }).completed &&
          this.deps.outbox &&
          lowTextPages.length > 0
        ) {
          const cap = this.deps.ocrPageCap ?? 500;
          const total = Math.min(lowTextPages.length, cap);
          const limitTotal = Math.max(0, lowTextPages.length - cap);
          const marked = await this.#queryJson(
            tx,
            'SELECT ops.document_ocr_mark_queued($1,$2,$3,$4) AS r',
            [orgId, versionId, total, limitTotal],
          );
          if ((marked as { marked: boolean }).marked)
            await this.deps.outbox.append(
              tx,
              {
                type: 'document.ocr.v1',
                ctx: { orgId },
                payload: { documentVersionId: versionId },
              },
              { id: documentOcrJobId(versionId), queue: 'doc-ocr' },
            );
        }
        // F7.1 §4.4 trigger: a DOCX version completing ready enqueues exactly
        // one preview job in the SAME transaction — the preparing transition
        // and the outbox row are atomic, and the deterministic job id makes
        // any re-execution converge. Only DOCX: PDFs are read directly and
        // images read through their converted PDF, so their preview state
        // stays not_needed; the SQL definer re-guards the media type.
        if (
          (result as { completed: boolean }).completed &&
          this.deps.outbox &&
          claim.mediaType ===
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        ) {
          const preparing = await this.#queryJson(
            tx,
            'SELECT ops.document_preview_mark_preparing($1,$2) AS r',
            [orgId, versionId],
          );
          if ((preparing as { marked: boolean }).marked)
            await this.deps.outbox.append(
              tx,
              {
                type: 'document.preview.v1',
                ctx: { orgId },
                payload: { documentVersionId: versionId },
              },
              { id: documentPreviewJobId(versionId), queue: 'doc-convert' },
            );
        }
        return result;
      },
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

  #quarantineValidationSource(
    key: string,
    sizeBytes: number,
    access: QuarantineAccess,
  ): ValidationByteSource {
    if (access.encrypted)
      return {
        sizeBytes,
        read: async (start, endInclusive) => {
          if (start >= sizeBytes) return new Uint8Array();
          return this.deps.encrypted.readActive({
            key,
            orgId: access.orgId,
            objectId: access.objectId,
            dekId: access.dekId,
            dek: access.dek,
            range: {
              start,
              endInclusive: Math.min(endInclusive, sizeBytes - 1),
            },
          });
        },
        readAll: () =>
          this.deps.encrypted.readActive({
            key,
            orgId: access.orgId,
            objectId: access.objectId,
            dekId: access.dekId,
            dek: access.dek,
          }),
      };
    return {
      sizeBytes,
      read: async (start, endInclusive) => {
        if (start >= sizeBytes) return new Uint8Array();
        return this.deps.storage.get(key, {
          start,
          endInclusive: Math.min(endInclusive, sizeBytes - 1),
        });
      },
      readAll: () => this.deps.storage.get(key),
    };
  }

  async #quarantineAccess(
    key: string,
    orgId: string,
    versionId: string,
  ): Promise<QuarantineAccess> {
    const prefix = await this.deps.storage.get(key, {
      start: 0,
      endInclusive: OBJECT_MAGIC.length - 1,
    });
    if (Buffer.from(prefix).toString('latin1') !== OBJECT_MAGIC)
      return { encrypted: false };
    return this.deps.database.withTenant({ orgId }, async (tx) => {
      const dek = await this.deps.keys.getOrCreateDek(tx, orgId);
      return {
        encrypted: true,
        orgId,
        objectId: versionId,
        dekId: dek.dekId,
        dek: dek.dek,
      };
    });
  }

  async #readActiveObject(input: {
    orgId: string;
    key: string;
    objectId: string;
  }): Promise<Uint8Array> {
    return this.deps.database.withTenant({ orgId: input.orgId }, async (tx) => {
      const dek = await this.deps.keys.getOrCreateDek(tx, input.orgId);
      return this.deps.encrypted.readActive({
        key: input.key,
        orgId: input.orgId,
        objectId: input.objectId,
        dekId: dek.dekId,
        dek: dek.dek,
      });
    });
  }

  async #openQuarantine(
    key: string,
    access: QuarantineAccess,
  ): Promise<import('node:stream').Readable> {
    const { Readable } = await import('node:stream');
    if (access.encrypted) {
      const opened = await this.deps.encrypted.openActive({
        key,
        orgId: access.orgId,
        objectId: access.objectId,
        dekId: access.dekId,
        dek: access.dek,
      });
      return opened.stream as import('node:stream').Readable;
    }
    const bytes = await this.deps.storage.get(key);
    return Readable.from([bytes]);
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
        convertedPdfObjectId: string | null;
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
      convertedPdfObjectId:
        typeof result.convertedPdfObjectId === 'string'
          ? result.convertedPdfObjectId
          : null,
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

  #startHeartbeat(orgId: string, versionId: string, token: string) {
    let active = true;
    let inFlight = false;
    const timer = setInterval(() => {
      if (!active || inFlight) return;
      inFlight = true;
      void this.#heartbeat(orgId, versionId, token)
        .catch(() => undefined)
        .finally(() => {
          inFlight = false;
        });
    }, this.#heartbeatIntervalMs);
    timer.unref();
    return () => {
      active = false;
      clearInterval(timer);
    };
  }

  async #heartbeat(orgId: string, versionId: string, token: string) {
    await this.deps.database.withTenant({ orgId }, async (tx) =>
      this.#queryJson(
        tx,
        'SELECT ops.document_processing_heartbeat($1,$2,$3)',
        [orgId, versionId, token],
      ),
    );
  }

  async #release(orgId: string, versionId: string, token: string) {
    await this.deps.database.withTenant({ orgId }, async (tx) =>
      this.#queryJson(tx, 'SELECT ops.document_processing_release($1,$2,$3)', [
        orgId,
        versionId,
        token,
      ]),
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
