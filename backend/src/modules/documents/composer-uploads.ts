import type { ComposerDocumentUploadReference } from '@lexon/contracts';
import {
  DocumentUploadRepository,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import { IdentityError } from '../identity-access/index.js';

const invalid = () => new IdentityError('VALIDATION_ERROR', 422);

export function composerUploadState(
  fileState:
    | 'pending'
    | 'uploaded'
    | 'completing'
    | 'completed'
    | 'refused'
    | 'cancelled',
  versionStatus?: string,
): ComposerDocumentUploadReference['state'] {
  if (fileState === 'refused' || fileState === 'cancelled') return 'failed';
  if (fileState === 'pending' || fileState === 'uploaded') return 'uploading';
  if (versionStatus === 'ready') return 'ready';
  if (versionStatus === 'failed' || versionStatus === 'blocked') return 'failed';
  return 'processing';
}

/**
 * Composer upload references are ids only. Resolution re-reads the upload
 * rows inside the caller's tenant transaction, enforces that the caller owns
 * an upload session rooted in the chat's container, and canonicalizes every
 * user-supplied display field from the database row. Object keys never enter
 * the returned run input.
 */
export async function resolveComposerDocumentUploads(
  tx: TenantSession,
  input: {
    readonly actorUserId: string;
    readonly projectId: string | null;
    readonly references: readonly ComposerDocumentUploadReference[] | undefined;
  },
): Promise<ComposerDocumentUploadReference[] | undefined> {
  if (input.references === undefined) return undefined;
  if (input.references.length === 0) return [];
  const uploads = new DocumentUploadRepository();
  const resolved: ComposerDocumentUploadReference[] = [];
  for (const reference of input.references) {
    const session = await uploads.session(tx, reference.uploadSessionId);
    if (
      !session ||
      session.ownerUserId !== input.actorUserId ||
      (session.state !== 'open' && session.state !== 'completed')
    )
      throw invalid();
    const containerMatches =
      input.projectId !== null
        ? session.projectId === input.projectId &&
          session.libraryScope === null &&
          session.libraryKind === null
        : session.projectId === null &&
          session.libraryScope === 'personal' &&
          session.libraryKind === 'files' &&
          session.libraryOwnerUserId === input.actorUserId &&
          session.folderId === null;
    if (!containerMatches) throw invalid();
    const file = (await uploads.files(tx, session.id)).find(
      (candidate) => candidate.id === reference.fileId,
    );
    if (!file) throw invalid();
    const version = file.resultingVersionId
      ? await uploads.versionState(tx, file.resultingVersionId)
      : null;
    resolved.push({
      uploadSessionId: session.id,
      fileId: file.id,
      ...(file.resultingDocumentId
        ? { documentId: file.resultingDocumentId }
        : {}),
      ...(file.resultingVersionId
        ? { documentVersionId: file.resultingVersionId }
        : {}),
      displayName: file.declaredName,
      mediaType:
        file.mediaType as ComposerDocumentUploadReference['mediaType'],
      state: composerUploadState(file.state, version?.status),
    });
  }
  return resolved;
}
