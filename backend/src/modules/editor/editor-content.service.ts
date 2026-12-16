import {
  TenantDatabase,
  requireSession,
} from '../../infrastructure/db/index.js';
import {
  EncryptedObjectStorage,
  type OrganizationKeyProvider,
} from '../../infrastructure/storage/index.js';
import { DocumentRepository } from '../documents/index.js';
import {
  currentVerifiedIdentity,
  IdentityError,
  type TenantRequestContext,
} from '../identity-access/index.js';
import { resolveEditorAccess, type EditorContainer } from './editor-access.js';

const notFound = () => new IdentityError('NOT_FOUND', 404);
const docxMedia =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function containerMetadata(container: EditorContainer) {
  return container.kind === 'project'
    ? { projectId: container.projectId }
    : { libraryScope: container.scope, libraryKind: container.libraryKind };
}

/** Canonical byte access for the editor canvas. This is deliberately separate
 * from export: opening the canvas records the first-view audit event, while
 * export records document.exported.v1. Neither event may substitute for the
 * other. */
export class EditorContentService {
  private readonly documents = new DocumentRepository();

  constructor(
    private readonly database: TenantDatabase,
    private readonly encrypted: EncryptedObjectStorage,
    private readonly keys: OrganizationKeyProvider,
  ) {}

  async currentDocx(
    ctx: TenantRequestContext,
    container: EditorContainer,
    documentId: string,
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
          version_number: number;
          object_key: string | null;
          status: string;
          media_type: string;
        }>(
          `SELECT d.display_name,v.id::text AS version_id,v.version_number,
             v.object_key,v.status,v.media_type
           FROM app.documents d
           JOIN app.document_versions v ON v.org_id=d.org_id
             AND v.id=d.current_version_id
           WHERE d.org_id=$1 AND d.id=$2 AND d.deleted_at IS NULL`,
          [ctx.orgId, documentId],
        );
        const version = row.rows[0];
        if (
          !version ||
          version.status !== 'ready' ||
          version.media_type !== docxMedia ||
          !version.object_key
        )
          throw notFound();
        const dek = await this.keys.getOrCreateDek(tx, ctx.orgId);
        const opened = await this.encrypted.openActive({
          key: version.object_key,
          orgId: ctx.orgId,
          objectId: version.version_id,
          dekId: dek.dekId,
          dek: dek.dek,
        });
        await this.documents.recordFirstView(tx, {
          sessionId: currentVerifiedIdentity().sessionId,
          container: containerMetadata(container),
          documentId,
          documentVersionId: version.version_id,
        });
        return {
          stream: opened.stream,
          mediaType: docxMedia,
          fileName: version.display_name,
          totalLength: opened.plaintextLength,
        };
      },
    );
  }
}
