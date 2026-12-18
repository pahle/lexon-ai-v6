import { Redis } from 'ioredis';
import type { TenantDatabase } from '../../infrastructure/db/index.js';
import {
  DocumentReconcileLane,
  OutboxRepository,
  documentProcessJobId,
} from '../../infrastructure/db/index.js';
import type { StoragePort } from '../../infrastructure/storage/index.js';
import { TabularLifecycleCleanupService } from '../lifecycle/index.js';

export interface DocumentReconcileOptions {
  /** Age after which orphaned bytes and dead records are eligible — the
   * quarantine lifecycle/record grace (spec §7.7: 24h). */
  graceMs: number;
  /** Processing lease; versions claimed longer ago are re-claimable and may
   * be requeued. */
  leaseMs: number;
}

export interface DocumentReconcileResult {
  orphanObjects: number;
  missingObjects: number;
  requeued: number;
  tombstones: number;
  deletionWork: number;
  tabularLifecycle: number;
}

/** Periodic reconciliation sweep (spec §7.7), scheduled locally inside the
 * document worker — deliberately not a cross-tenant outbox type. Each pass:
 * deletes orphan quarantine objects past grace, converges records whose
 * object is absent, requeues stuck nonterminal versions past lease, and
 * physically cleans tombstoned documents. Database work goes through the
 * service lane (0057 SECURITY DEFINER functions) because the sweep is
 * cross-tenant by nature and tombstoned rows are invisible even to their
 * own org through RLS. Counts are safe numbers only: object keys, file
 * names, and org ids never leave the worker. */
export class DocumentReconcileService {
  readonly #outbox: OutboxRepository;
  readonly #lane: DocumentReconcileLane;
  readonly #tabularCleanup?: TabularLifecycleCleanupService;
  readonly #valkey?: Redis;

  constructor(
    private readonly database: TenantDatabase,
    private readonly storage: StoragePort,
    private readonly options: DocumentReconcileOptions,
    appUrl?: string,
    valkeyUrl?: string,
  ) {
    if (
      !Number.isSafeInteger(options.graceMs) ||
      options.graceMs < 1 ||
      !Number.isSafeInteger(options.leaseMs) ||
      options.leaseMs < 1 ||
      !appUrl
    )
      throw new Error('Invalid reconciliation configuration');
    this.#outbox = new OutboxRepository(database);
    this.#lane = new DocumentReconcileLane(appUrl);
    if (valkeyUrl) {
      this.#valkey = new Redis(valkeyUrl, {
        maxRetriesPerRequest: 1,
        retryStrategy: () => null,
        lazyConnect: true,
      });
      this.#tabularCleanup = new TabularLifecycleCleanupService(
        appUrl,
        storage,
        this.#valkey,
      );
    }
  }

  async close(): Promise<void> {
    await this.#tabularCleanup?.close();
    this.#valkey?.disconnect();
    await this.#lane.close();
  }

  async reconcile(now: Date): Promise<DocumentReconcileResult> {
    const graceBefore = new Date(now.getTime() - this.options.graceMs);
    const leaseBefore = new Date(now.getTime() - this.options.leaseMs);
    const orphanObjects = await this.#deleteOrphanObjects(graceBefore);
    const missingObjects = await this.#convergeMissingObjects(graceBefore);
    const requeued = await this.#requeueStuckVersions(leaseBefore);
    const tombstones = await this.#cleanTombstones(graceBefore);
    const deletionWork = await this.#drainDeletionWork(graceBefore);
    const tabularLifecycle = (await this.#tabularCleanup?.processDue()) ?? 0;
    return {
      orphanObjects,
      missingObjects,
      requeued,
      tombstones,
      deletionWork,
      tabularLifecycle,
    };
  }

  /** An object is deleted when it is older than the grace window — the
   * application-layer guarantee of the 24h quarantine expiry, independent
   * of the bucket lifecycle rule (reviewer condition from task 5) — or
   * when no live session-file row references it, whatever its age: rows
   * exist before their bytes land, so such an object is orphaned by
   * definition, and incomplete multipart parts never appear in listings.
   * In practice the criteria converge (an unexpired open session is at
   * most an hour old), but both are enforced so neither a broken lifecycle
   * nor a lost record can retain bytes. */
  async #deleteOrphanObjects(graceBefore: Date): Promise<number> {
    let deleted = 0;
    const objects = await this.storage.list('quarantine/');
    for (const object of objects) {
      const expired = object.lastModified < graceBefore;
      if (!expired && (await this.#lane.objectLive(object.key))) continue;
      try {
        await this.storage.delete(object.key);
        deleted += 1;
      } catch {
        // A deletion failure must not stall the sweep — the object is
        // re-examined next pass.
      }
    }

    // F7.1 task 14: enumerate the structural active kind dimension for
    // enrichment objects. Superseded OCR checkpoints are garbage only once
    // their version is terminal/gone; the SQL classifier encodes that rule.
    // Unlike quarantine bytes there is no age condition here: the narrow
    // store-before-attach race is protected by the nonterminal-state
    // classifier, and once SQL says orphan the object can never become live.
    const activeObjects = await this.storage.list('active/');
    for (const object of activeObjects) {
      const parts = object.key.split('/');
      if (parts.length !== 6 || parts[0] !== 'active') continue;
      const [, orgId, documentId, versionId, kind, objectId] = parts;
      if (!orgId || !documentId || !versionId || !kind || !objectId) continue;
      if (versionId === 'drafts') {
        // Draft saves store the new encrypted generation before the row is
        // atomically repointed. Age protects that store-before-attach race;
        // once past grace, only the exact row reference keeps the object live.
        if (object.lastModified >= graceBefore) continue;
        const live = await this.#lane.draftObjectLive({
          orgId,
          documentId,
          userId: kind,
          objectKey: object.key,
        });
        if (live) continue;
        try {
          await this.storage.delete(object.key);
          deleted += 1;
        } catch {
          // Retried by the next pass.
        }
        continue;
      }
      if (
        kind !== 'ocr-artifact' &&
        kind !== 'converted-pdf' &&
        kind !== 'preview-rendition'
      )
        continue;
      const state = await this.#lane.derivedObjectState({
        orgId,
        documentId,
        versionId,
        kind,
        objectId,
      });
      if (state !== 'orphan') continue;
      try {
        await this.storage.delete(object.key);
        deleted += 1;
      } catch {
        // Retried by the next pass.
      }
    }
    return deleted;
  }

  /** Nonterminal session-file rows past grace whose object is absent — the
   * bytes never landed or already expired, so the record can never
   * complete. Converged to cancelled: terminal, safe, and free of
   * misleading refusal vocabulary. */
  async #convergeMissingObjects(graceBefore: Date): Promise<number> {
    const rows = await this.#lane.deadFiles(graceBefore);
    let converged = 0;
    for (const row of rows) {
      const head = await this.storage
        .head(row.quarantine_object_key)
        .catch(() => null);
      if (head !== null) continue;
      if (await this.#lane.cancelFile(row.org_id, row.session_id, row.id))
        converged += 1;
    }
    return converged;
  }

  /** Versions claimed past lease in a nonterminal status: the worker
   * holding them is gone. The deterministic job id dedupes against any
   * in-flight row, so requeueing is safe even when the original dispatch
   * is merely slow rather than dead. */
  async #requeueStuckVersions(leaseBefore: Date): Promise<number> {
    const rows = await this.#lane.stuckVersions(leaseBefore);
    let requeued = 0;
    for (const version of rows) {
      await this.database.withTenant(
        { orgId: version.org_id, userId: version.created_by_user_id },
        async (tx) => {
          await this.#outbox.append(
            tx,
            {
              type: 'document.process.v1',
              ctx: {
                orgId: version.org_id,
                userId: version.created_by_user_id,
              },
              payload: { documentVersionId: version.id },
            },
            { id: documentProcessJobId(version.id), queue: 'document' },
          );
        },
      );
      requeued += 1;
    }
    return requeued;
  }

  /** Tombstoned documents past grace: delete remaining active objects,
   * then the rows. Objects go first because row removal is the
   * irreversible step; a partial pass simply retries next sweep. */
  async #cleanTombstones(graceBefore: Date): Promise<number> {
    const rows = await this.#lane.tombstones(graceBefore);
    let cleaned = 0;
    for (const document of rows) {
      const keys = await this.#lane.tombstoneKeys(document.org_id, document.id);
      let bytesGone = true;
      for (const key of keys) {
        try {
          await this.storage.delete(key);
        } catch {
          bytesGone = false;
        }
      }
      try {
        const objects = await this.storage.list(
          `active/${document.org_id}/${document.id}/`,
        );
        for (const object of objects) await this.storage.delete(object.key);
      } catch {
        bytesGone = false;
      }
      if (!bytesGone) continue;
      if (await this.#lane.deleteTombstone(document.org_id, document.id))
        cleaned += 1;
    }
    return cleaned;
  }

  /** 0060 work-lane drain — the backstop for deletions whose rows no longer
   * exist (the project-delete cascade wipes them wholesale, so only the
   * work row's captured keys can drive the purge) and the converger for
   * standalone deletions, whose work rows double the tombstone discovery
   * path harmlessly: whichever path runs first, the other's DELETEs become
   * no-ops and object deletion is idempotent. */
  async #drainDeletionWork(graceBefore: Date): Promise<number> {
    const rows = await this.#lane.cleanupPending(graceBefore);
    let drained = 0;
    for (const row of rows) {
      let bytesGone = true;
      for (const key of row.object_keys) {
        try {
          await this.storage.delete(key);
        } catch {
          bytesGone = false;
        }
      }
      try {
        const objects = await this.storage.list(
          `active/${row.org_id}/${row.document_id}/`,
        );
        for (const object of objects) await this.storage.delete(object.key);
      } catch {
        bytesGone = false;
      }
      if (!bytesGone) continue;
      if (await this.#lane.cleanupFinish(row.org_id, row.document_id))
        drained += 1;
    }
    return drained;
  }
}
