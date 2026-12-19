// F7 task 11 — documents client. Single fetch layer for the matter
// documents UI: keyset list with weak-ETag conditionals (the polling
// contract — 304 must never hit the error path), detail/versions,
// mutations, upload sessions, and pure URL builders. Wire shapes validate
// against the shared contracts: a malformed page is a client error, never
// a silently empty table.
import * as contracts from '@lexon/contracts';
import { ChatClientError, chatClientError } from './chat-errors';
import { z } from 'zod';
import { notifyIdentityFallbackHint } from './identity-client';
import { parseJsonResponse, requestJson } from './request-json';

export interface DocumentsClientOptions {
  readonly baseUrl: string;
  readonly fetch?: typeof fetch | undefined;
}

export interface DocumentListInput {
  readonly query?: string;
  readonly sort?: 'name' | 'uploaded';
  readonly cursor?: string;
  readonly limit?: number;
}

export type DocumentListResult =
  | { readonly notModified: true; readonly etag: string }
  | {
      readonly notModified: false;
      readonly page: contracts.DocumentPage;
      readonly etag: string | null;
    };

export interface DocumentsApi {
  list(
    projectId: string,
    input: DocumentListInput,
    options?: { ifNoneMatch?: string; signal?: AbortSignal },
  ): Promise<DocumentListResult>;
  detail(
    projectId: string,
    documentId: string,
  ): Promise<contracts.DocumentSummary>;
  versions(
    projectId: string,
    documentId: string,
  ): Promise<contracts.DocumentVersionPage>;
  rename(
    projectId: string,
    documentId: string,
    input: contracts.DocumentRenameInput,
  ): Promise<void>;
  retry(
    projectId: string,
    documentId: string,
    input: contracts.DocumentRetryInput,
  ): Promise<void>;
  delete(projectId: string, documentId: string): Promise<void>;
  folderTree(
    projectId: string,
    input?: {
      folderId?: string;
      sort?: 'name' | 'uploaded';
      cursor?: string;
      limit?: number;
    },
    signal?: AbortSignal,
  ): Promise<contracts.FolderTreeLevel>;
  createFolder(
    projectId: string,
    input: contracts.FolderCreateInput,
  ): Promise<contracts.Folder>;
  moveDocuments(
    projectId: string,
    input: contracts.MoveInput,
    signal?: AbortSignal,
  ): Promise<contracts.MoveResult>;
  moveFolders(
    projectId: string,
    input: contracts.MoveInput,
    signal?: AbortSignal,
  ): Promise<contracts.MoveResult>;
  folderDeleteCounts(
    projectId: string,
    folderId: string,
    signal?: AbortSignal,
  ): Promise<contracts.FolderDeleteCounts>;
  deleteFolder(
    projectId: string,
    folderId: string,
    input: contracts.FolderDeleteInput,
    signal?: AbortSignal,
  ): Promise<void>;
  deleteDocuments(
    projectId: string,
    input: contracts.DocumentsBulkDeleteInput,
    signal?: AbortSignal,
  ): Promise<contracts.BulkDeleteResult>;
  createUploadSession(
    projectId: string,
    input: contracts.DocumentUploadSessionCreateInput,
  ): Promise<contracts.DocumentUploadSession>;
  getUploadSession(
    projectId: string,
    sessionId: string,
  ): Promise<contracts.DocumentUploadSession>;
  completeUploadFile(
    projectId: string,
    sessionId: string,
    fileId: string,
  ): Promise<contracts.DocumentUploadSessionFile>;
  cancelUploadSession(projectId: string, sessionId: string): Promise<void>;
  downloadUrl(projectId: string, documentId: string, version: number): string;
  contentUrl(
    projectId: string,
    documentId: string,
    version: number,
    source?: contracts.DocumentContentSource,
  ): string;
  // F7.1 enrichment retries — version-id routes returning 202 with no body.
  retryOcr(
    projectId: string,
    documentId: string,
    versionId: string,
  ): Promise<void>;
  retryPreview(
    projectId: string,
    documentId: string,
    versionId: string,
  ): Promise<void>;
  openEditor(
    projectId: string,
    documentId: string,
  ): Promise<contracts.EditorOpenResult>;
  downloadEditorDraft(
    projectId: string,
    documentId: string,
  ): Promise<Uint8Array>;
  saveEditorDraft(
    projectId: string,
    documentId: string,
    input: contracts.EditorDraftSaveInput & { bytes: Uint8Array },
  ): Promise<void>;
  saveEditorVersion(
    projectId: string,
    documentId: string,
    input: contracts.EditorVersionSaveInput & { bytes: Uint8Array },
  ): Promise<contracts.EditorVersionCreateResult>;
  restoreEditorVersion(
    projectId: string,
    documentId: string,
    versionId: string,
  ): Promise<contracts.EditorVersionCreateResult>;
  renameEditorVersion(
    projectId: string,
    documentId: string,
    versionId: string,
    input: contracts.EditorVersionRenameInput,
  ): Promise<void>;
  deleteEditorVersion(
    projectId: string,
    documentId: string,
    versionId: string,
  ): Promise<void>;
  acquireEditorLock(
    projectId: string,
    documentId: string,
  ): Promise<contracts.EditorLock>;
  heartbeatEditorLock(
    projectId: string,
    documentId: string,
    leaseToken: string,
  ): Promise<contracts.EditorLock>;
  releaseEditorLock(
    projectId: string,
    documentId: string,
    leaseToken: string,
  ): Promise<void>;
  forceReleaseEditorLock(projectId: string, documentId: string): Promise<void>;
  listEditorEdits(
    projectId: string,
    documentId: string,
  ): Promise<contracts.DocumentEditListResult>;
  decideEditorEdit(
    projectId: string,
    documentId: string,
    editId: string,
    input: contracts.DocumentEditDecisionInput,
  ): Promise<contracts.DocumentEditDecisionResult>;
  editorExportUrl(
    projectId: string,
    documentId: string,
    format: contracts.EditorExportFormat,
  ): string;
}

export function createDocumentsClient(
  options: DocumentsClientOptions,
): DocumentsApi {
  if (
    !options.baseUrl.startsWith('/') ||
    options.baseUrl.startsWith('//') ||
    /[\\?#]/.test(options.baseUrl)
  )
    throw new Error('Documents API must use the same origin');

  const base = options.baseUrl.replace(/\/$/, '');
  const id = (value: string) => contracts.UuidSchema.parse(value);
  const documents = (projectId: string) =>
    `${base}/projects/${id(projectId)}/documents`;

  async function call<T>(
    path: string,
    schema: z.ZodType<T> | null,
    method = 'GET',
    body?: unknown,
    extras?: { headers?: Record<string, string>; signal?: AbortSignal },
  ): Promise<T> {
    const response = await requestJson(
      base + path,
      {
        fetch: options.fetch,
        method,
        body,
        ...(extras?.headers !== undefined ? { headers: extras.headers } : {}),
        ...(extras?.signal !== undefined ? { signal: extras.signal } : {}),
      },
      () => new ChatClientError('AI_PROVIDER_UNAVAILABLE', 503),
    );
    if (notifyIdentityFallbackHint(response))
      throw new ChatClientError('AI_ACCESS_REVOKED', response.status);
    if (!response.ok) throw await chatClientError(response);
    return parseJsonResponse(
      response,
      schema,
      () => new ChatClientError('AI_INTERNAL', 503),
    );
  }

  async function bytesRequest(
    path: string,
    method: string,
    bytes?: Uint8Array,
  ): Promise<Response> {
    const response = await (options.fetch ?? globalThis.fetch)(base + path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        'content-type':
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      },
      ...(bytes ? { body: bytes as BodyInit } : {}),
    });
    if (!response.ok) throw await chatClientError(response);
    return response;
  }

  function editorPath(projectId: string, documentId: string) {
    return `/projects/${id(projectId)}/documents/${id(documentId)}/editor`;
  }

  function binaryQuery(input: {
    baseVersionId: string;
    sha256: string;
    sizeBytes: number;
    conflictBranch?: boolean | undefined;
    branchLabel?: string | undefined;
  }) {
    const params = new URLSearchParams({
      baseVersionId: input.baseVersionId,
      sha256: input.sha256,
      sizeBytes: String(input.sizeBytes),
    });
    if (input.conflictBranch === true) params.set('conflictBranch', 'true');
    if (input.branchLabel !== undefined)
      params.set('branchLabel', input.branchLabel);
    return params.toString();
  }

  return {
    async list(projectId, input, listOptions) {
      const params = new URLSearchParams();
      if (input.query !== undefined) params.set('query', input.query);
      if (input.sort !== undefined) params.set('sort', input.sort);
      if (input.limit !== undefined) params.set('limit', String(input.limit));
      if (input.cursor !== undefined) params.set('cursor', input.cursor);
      const suffix = params.size > 0 ? `?${params.toString()}` : '';
      const response = await requestJson(
        `${documents(projectId)}${suffix}`,
        {
          fetch: options.fetch,
          headers:
            listOptions?.ifNoneMatch === undefined
              ? {}
              : { 'if-none-match': listOptions.ifNoneMatch },
          ...(listOptions?.signal !== undefined
            ? { signal: listOptions.signal }
            : {}),
        },
        () => new ChatClientError('AI_PROVIDER_UNAVAILABLE', 503),
      );
      if (notifyIdentityFallbackHint(response))
        throw new ChatClientError('AI_ACCESS_REVOKED', response.status);
      if (response.status === 304)
        return {
          notModified: true as const,
          etag: response.headers.get('etag') ?? '',
        };
      if (!response.ok) throw await chatClientError(response);
      return {
        notModified: false as const,
        page: await parseJsonResponse(
          response,
          contracts.DocumentPageSchema,
          () => new ChatClientError('AI_INTERNAL', 503),
        ),
        etag: response.headers.get('etag'),
      };
    },
    detail: (projectId, documentId) =>
      call(
        `/projects/${id(projectId)}/documents/${id(documentId)}`,
        contracts.DocumentSummarySchema,
      ),
    versions: (projectId, documentId) =>
      call(
        `/projects/${id(projectId)}/documents/${id(documentId)}/versions`,
        contracts.DocumentVersionPageSchema,
      ),
    rename: async (projectId, documentId, input) => {
      await call(
        `/projects/${id(projectId)}/documents/${id(documentId)}`,
        null,
        'PATCH',
        contracts.DocumentRenameInputSchema.parse(input),
      );
    },
    retry: async (projectId, documentId, input) => {
      await call(
        `/projects/${id(projectId)}/documents/${id(documentId)}/retry`,
        null,
        'POST',
        contracts.DocumentRetryInputSchema.parse(input),
      );
    },
    delete: async (projectId, documentId) => {
      await call(
        `/projects/${id(projectId)}/documents/${id(documentId)}`,
        null,
        'DELETE',
      );
    },
    folderTree: (projectId, input = {}, signal) => {
      const params = new URLSearchParams();
      if (input.folderId !== undefined) params.set('folderId', input.folderId);
      if (input.sort !== undefined) params.set('sort', input.sort);
      if (input.cursor !== undefined) params.set('cursor', input.cursor);
      if (input.limit !== undefined) params.set('limit', String(input.limit));
      const suffix = params.size > 0 ? `?${params.toString()}` : '';
      return call(
        `/projects/${id(projectId)}/folders${suffix}`,
        contracts.FolderTreeLevelSchema,
        'GET',
        undefined,
        { ...(signal === undefined ? {} : { signal }) },
      );
    },
    createFolder: (projectId, input) =>
      call(
        `/projects/${id(projectId)}/folders`,
        contracts.FolderSchema,
        'POST',
        contracts.FolderCreateInputSchema.parse(input),
      ),
    moveDocuments: (projectId, input, signal) =>
      call(
        `/projects/${id(projectId)}/documents/move`,
        contracts.MoveResultSchema,
        'POST',
        contracts.MoveInputSchema.parse(input),
        { ...(signal === undefined ? {} : { signal }) },
      ),
    moveFolders: (projectId, input, signal) =>
      call(
        `/projects/${id(projectId)}/folders/move`,
        contracts.MoveResultSchema,
        'POST',
        contracts.MoveInputSchema.parse(input),
        { ...(signal === undefined ? {} : { signal }) },
      ),
    folderDeleteCounts: (projectId, folderId, signal) =>
      call(
        `/projects/${id(projectId)}/folders/${id(folderId)}/delete-counts`,
        contracts.FolderDeleteCountsSchema,
        'GET',
        undefined,
        { ...(signal === undefined ? {} : { signal }) },
      ),
    deleteFolder: (projectId, folderId, input, signal) =>
      call(
        `/projects/${id(projectId)}/folders/${id(folderId)}`,
        null,
        'DELETE',
        contracts.FolderDeleteInputSchema.parse(input),
        { ...(signal === undefined ? {} : { signal }) },
      ),
    deleteDocuments: (projectId, input, signal) =>
      call(
        `/projects/${id(projectId)}/documents/delete`,
        contracts.BulkDeleteResultSchema,
        'POST',
        contracts.DocumentsBulkDeleteInputSchema.parse(input),
        { ...(signal === undefined ? {} : { signal }) },
      ),
    createUploadSession: (projectId, input) =>
      call(
        `/projects/${id(projectId)}/upload-sessions`,
        contracts.DocumentUploadSessionSchema,
        'POST',
        contracts.DocumentUploadSessionCreateInputSchema.parse(input),
      ),
    getUploadSession: (projectId, sessionId) =>
      call(
        `/projects/${id(projectId)}/upload-sessions/${id(sessionId)}`,
        contracts.DocumentUploadSessionSchema,
      ),
    completeUploadFile: (projectId, sessionId, fileId) =>
      call(
        `/projects/${id(projectId)}/upload-sessions/${id(sessionId)}/files/${id(fileId)}/complete`,
        // The route returns the completed file entry, not the session —
        // the backend integration spec pins completed.state/documentId.
        contracts.DocumentUploadSessionFileSchema,
        'POST',
      ),
    cancelUploadSession: (projectId, sessionId) =>
      call(
        `/projects/${id(projectId)}/upload-sessions/${id(sessionId)}/cancel`,
        // 204 empty body — the integration spec pins the status, and
        // parsing a schema against it would always throw.
        null,
        'POST',
      ),
    downloadUrl: (projectId, documentId, version) =>
      `${documents(projectId)}/${id(documentId)}/versions/${version}/download`,
    // Download has no source parameter by design — it always serves the
    // original. Content is the viewer lane: ocr / rendition resolve
    // server-side (F7.1 §4.5), original is the default.
    contentUrl: (projectId, documentId, version, source) =>
      `${documents(projectId)}/${id(documentId)}/versions/${version}/content${
        source === undefined ? '' : `?source=${source}`
      }`,
    retryOcr: async (projectId, documentId, versionId) => {
      await call(
        `/projects/${id(projectId)}/documents/${id(documentId)}/versions/${id(versionId)}/ocr:retry`,
        null,
        'POST',
        contracts.DocumentOcrRetryInputSchema.parse({}),
      );
    },
    retryPreview: async (projectId, documentId, versionId) => {
      await call(
        `/projects/${id(projectId)}/documents/${id(documentId)}/versions/${id(versionId)}/preview:retry`,
        null,
        'POST',
        contracts.DocumentPreviewRetryInputSchema.parse({}),
      );
    },
    openEditor: (projectId, documentId) =>
      call(editorPath(projectId, documentId), contracts.EditorOpenResultSchema),
    downloadEditorDraft: async (projectId, documentId) => {
      const response = await bytesRequest(
        `${editorPath(projectId, documentId)}/draft`,
        'GET',
      );
      return new Uint8Array(await response.arrayBuffer());
    },
    saveEditorDraft: async (projectId, documentId, input) => {
      const parsed = contracts.EditorDraftSaveInputSchema.parse({
        baseVersionId: input.baseVersionId,
        sha256: input.sha256,
        sizeBytes: input.sizeBytes,
      });
      await bytesRequest(
        `${editorPath(projectId, documentId)}/draft?${binaryQuery(parsed)}`,
        'PUT',
        input.bytes,
      );
    },
    saveEditorVersion: async (projectId, documentId, input) => {
      const parsed = contracts.EditorVersionSaveInputSchema.parse({
        baseVersionId: input.baseVersionId,
        sha256: input.sha256,
        sizeBytes: input.sizeBytes,
        ...(input.conflictBranch === true ? { conflictBranch: true } : {}),
        ...(input.branchLabel !== undefined
          ? { branchLabel: input.branchLabel }
          : {}),
      });
      const response = await bytesRequest(
        `${editorPath(projectId, documentId)}/versions?${binaryQuery(parsed)}`,
        'PUT',
        input.bytes,
      );
      return contracts.EditorVersionCreateResultSchema.parse(
        await response.json(),
      );
    },
    acquireEditorLock: (projectId, documentId) =>
      call(
        `${editorPath(projectId, documentId)}/lock`,
        contracts.EditorLockSchema,
        'POST',
      ),
    heartbeatEditorLock: (projectId, documentId, leaseToken) =>
      call(
        `${editorPath(projectId, documentId)}/lock/heartbeat`,
        contracts.EditorLockSchema,
        'POST',
        contracts.EditorLockHeartbeatInputSchema.parse({ leaseToken }),
      ),
    releaseEditorLock: async (projectId, documentId, leaseToken) => {
      await call(
        `${editorPath(projectId, documentId)}/lock/release`,
        null,
        'POST',
        contracts.EditorLockReleaseInputSchema.parse({ leaseToken }),
      );
    },
    forceReleaseEditorLock: async (projectId, documentId) => {
      await call(
        `${editorPath(projectId, documentId)}/lock/force-release`,
        null,
        'POST',
      );
    },
    restoreEditorVersion: (projectId, documentId, versionId) =>
      call(
        `${editorPath(projectId, documentId)}/versions/${id(versionId)}/restore`,
        contracts.EditorVersionCreateResultSchema,
        'POST',
      ),
    renameEditorVersion: async (projectId, documentId, versionId, input) => {
      await call(
        `${editorPath(projectId, documentId)}/versions/${id(versionId)}/rename`,
        null,
        'POST',
        contracts.EditorVersionRenameInputSchema.parse(input),
      );
    },
    deleteEditorVersion: async (projectId, documentId, versionId) => {
      await call(
        `${editorPath(projectId, documentId)}/versions/${id(versionId)}`,
        null,
        'DELETE',
      );
    },
    listEditorEdits: (projectId, documentId) =>
      call(
        `${editorPath(projectId, documentId)}/edits`,
        contracts.DocumentEditListResultSchema,
      ),
    decideEditorEdit: (projectId, documentId, editId, input) =>
      call(
        `${editorPath(projectId, documentId)}/edits/${id(editId)}/decision`,
        contracts.DocumentEditDecisionResultSchema,
        'POST',
        contracts.DocumentEditDecisionInputSchema.parse(input),
      ),
    editorExportUrl: (projectId, documentId, format) =>
      `${base}${editorPath(projectId, documentId)}/export?format=${format}`,
  };
}
