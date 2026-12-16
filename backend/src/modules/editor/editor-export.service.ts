import { randomUUID } from 'node:crypto';
import {
  TenantDatabase,
  requireSession,
} from '../../infrastructure/db/index.js';
import {
  EncryptedObjectStorage,
  type OrganizationKeyProvider,
} from '../../infrastructure/storage/index.js';
import { AuditService } from '../audit/index.js';
import {
  IdentityError,
  type TenantRequestContext,
} from '../identity-access/index.js';
import type { EditorExportFormat } from '@lexon/contracts';
import { resolveEditorAccess, type EditorContainer } from './editor-access.js';

const notFound = () => new IdentityError('NOT_FOUND', 404);
const conflict = () => new IdentityError('CONFLICT', 409);
const docxMedia =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function containerMetadata(container: EditorContainer) {
  return container.kind === 'project'
    ? { projectId: container.projectId }
    : { libraryScope: container.scope, libraryKind: container.libraryKind };
}

/** Editor export is a read operation, but audit lands before bytes are
 * released. DOCX is the canonical encrypted object; PDF is only the derived
 * object recorded for the same immutable version, so freshness is structural
 * rather than timestamp-best-effort. */
export class EditorExportService {
  private readonly audit = new AuditService();

  constructor(
    private readonly database: TenantDatabase,
    private readonly encrypted: EncryptedObjectStorage,
    private readonly keys: OrganizationKeyProvider,
  ) {}

  async export(
    ctx: TenantRequestContext,
    container: EditorContainer,
    documentId: string,
    format: EditorExportFormat,
  ): Promise<{
    stream: NodeJS.ReadableStream;
    mediaType: string;
    fileName: string;
    totalLength: number;
  }> {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        await resolveEditorAccess(tx, container, documentId);
        const { client } = requireSession(tx);
        const row = await client.query<{
          display_name: string;
          version_id: string;
          object_key: string | null;
          status: string;
          media_type: string;
          preview_rendition_object_id: string | null;
          converted_pdf_object_id: string | null;
        }>(
          `SELECT d.display_name,v.id::text AS version_id,v.object_key,v.status,
             v.media_type,v.preview_rendition_object_id::text,
             v.converted_pdf_object_id::text
           FROM app.documents d
           JOIN app.document_versions v ON v.org_id=d.org_id
             AND v.id=d.current_version_id
           WHERE d.org_id=$1 AND d.id=$2 AND d.deleted_at IS NULL`,
          [ctx.orgId, documentId],
        );
        const version = row.rows[0];
        if (!version || version.status !== 'ready' || !version.object_key)
          throw notFound();
        let objectKey = version.object_key;
        let objectId = version.version_id;
        let mediaType = docxMedia;
        if (format === 'pdf') {
          const derivedObjectId =
            version.preview_rendition_object_id ??
            version.converted_pdf_object_id;
          if (!derivedObjectId) throw conflict();
          const kind = version.preview_rendition_object_id
            ? 'preview-rendition'
            : 'converted-pdf';
          objectKey = `active/${ctx.orgId}/${documentId}/${version.version_id}/${kind}/${derivedObjectId}`;
          objectId = derivedObjectId;
          mediaType = 'application/pdf';
        }
        const dek = await this.keys.getOrCreateDek(tx, ctx.orgId);
        const opened = await this.encrypted.openActive({
          key: objectKey,
          orgId: ctx.orgId,
          objectId,
          dekId: dek.dekId,
          dek: dek.dek,
        });
        await this.audit.append(tx, {
          version: 1,
          eventId: randomUUID(),
          occurredAt: new Date().toISOString(),
          type: 'document.exported.v1',
          outcome: 'success',
          orgId: ctx.orgId,
          actorUserId: ctx.userId,
          metadata: {
            ...containerMetadata(container),
            documentId,
            documentVersionId: version.version_id,
            format,
          } as never,
        });
        return {
          stream: opened.stream,
          mediaType,
          fileName:
            format === 'pdf'
              ? version.display_name.replace(/\.docx$/iu, '.pdf')
              : version.display_name,
          totalLength: opened.plaintextLength,
        };
      },
    );
  }
}
