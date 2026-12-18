import {
  requireSession,
  type TenantDatabase,
} from '../../infrastructure/db/index.js';
import type {
  EncryptedObjectStorage,
  OrganizationKeyProvider,
} from '../../infrastructure/storage/index.js';
import type { AddinInsertionDocumentPort } from './addin-insertion.service.js';

/**
 * F19 task 9: document-bytes bridge for the insertion package. Reuses the
 * canonical encrypted-storage pipeline — tenant-scoped query, ready-status
 * and docx-media enforcement, org DEK decryption. Deliberately NOT the
 * editor canvas path: insertion retrieval is not a document viewing and
 * records no first-view audit. Bytes exist in memory only for the worker
// round-trip; nothing persists.
 *
 * Container-scoped access resolution (project/ethical-wall binding) is
 * embedded in the approved operation args by the word_chat insertion tool;
// RLS plus the org-scoped lookup here is the floor, never the ceiling.
 */
export function createInsertionDocumentsAdapter(dependencies: {
  readonly database: TenantDatabase;
  readonly encrypted: EncryptedObjectStorage;
  readonly keys: OrganizationKeyProvider;
}): AddinInsertionDocumentPort {
  return {
    async load(caller, documentId) {
      return dependencies.database.withTenant(
        { orgId: caller.orgId, userId: caller.userId },
        async (tx) => {
          const { client } = requireSession(tx);
          const row = await client.query<{
            version_id: string;
            object_key: string | null;
            status: string;
            media_type: string;
          }>(
            `SELECT v.id::text AS version_id,v.object_key,v.status,v.media_type
             FROM app.documents d
             JOIN app.document_versions v ON v.org_id=d.org_id
               AND v.id=d.current_version_id
             WHERE d.org_id=$1 AND d.id=$2 AND d.deleted_at IS NULL`,
            [caller.orgId, documentId],
          );
          const version = row.rows[0];
          if (
            !version ||
            version.status !== 'ready' ||
            version.media_type !==
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
            !version.object_key
          )
            return null;
          const dek = await dependencies.keys.getOrCreateDek(tx, caller.orgId);
          const opened = await dependencies.encrypted.openActive({
            key: version.object_key,
            orgId: caller.orgId,
            objectId: version.version_id,
            dekId: dek.dekId,
            dek: dek.dek,
          });
          const chunks: Buffer[] = [];
          for await (const chunk of opened.stream) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          const bytes = new Uint8Array(Buffer.concat(chunks));
          const { createHash } = await import('node:crypto');
          return {
            bytes,
            snapshotHash: createHash('sha256').update(bytes).digest('hex'),
          };
        },
      );
    },
  };
}
