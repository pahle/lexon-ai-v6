import {
  BulkDeleteResultSchema,
  DocumentsBulkDeleteInputSchema,
  FolderCreateInputSchema,
  FolderDeleteCountsSchema,
  FolderDeleteInputSchema,
  ErrorResponseSchema,
  FolderSchema,
  FolderTreeLevelSchema,
  LibraryDocumentSearchResultSchema,
  FolderRenameInputSchema,
  LibraryCopyInputSchema,
  LibraryCopyResultSchema,
  LibraryPresetImportInputSchema,
  LibraryPresetImportResultSchema,
  LibraryPresetListSchema,
  MoveInputSchema,
  MoveResultSchema,
  type BulkDeleteResult,
  type DocumentsBulkDeleteInput,
  type FolderCreateInput,
  type FolderDeleteCounts,
  type Folder,
  type FolderDeleteInput,
  type FolderTreeLevel,
  type LibraryDocumentSearchResult,
  type LibraryFileType,
  type LibraryKind,
  type LibraryScope,
  type FolderRenameInput,
  type LibraryCopyInput,
  type LibraryCopyResult,
  type LibraryPresetImportInput,
  type LibraryPresetImportResult,
  type LibraryPresetList,
  type MoveInput,
  type MoveResult,
} from '@lexon/contracts';
import { parseJsonResponse, requestJson } from './request-json';
import type { ErrorCorrelation } from './request-json';

export class LibraryClientError extends Error {
  readonly requestId?: string;
  readonly transport?: true;

  constructor(
    readonly code: string,
    readonly status: number | null,
    message = 'The library request could not be completed.',
    metadata: ErrorCorrelation = {},
  ) {
    super(message);
    this.name = 'LibraryClientError';
    if (metadata.requestId !== undefined) this.requestId = metadata.requestId;
    if (metadata.transport !== undefined) this.transport = metadata.transport;
  }
}

function correlation(requestId: string | null): ErrorCorrelation {
  return requestId === null ? {} : { requestId };
}

export type LibraryTreeInput = {
  folderId?: string | undefined;
  sort?: 'name' | 'uploaded' | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type LibrarySearchInput = {
  query?: string | undefined;
  type?: LibraryFileType | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type LibraryApi = {
  treeLevel(
    scope: LibraryScope,
    kind: LibraryKind,
    input?: LibraryTreeInput,
    signal?: AbortSignal,
  ): Promise<FolderTreeLevel>;
  createFolder(
    scope: LibraryScope,
    kind: LibraryKind,
    input: FolderCreateInput,
    signal?: AbortSignal,
  ): Promise<Folder>;
  renameFolder(
    scope: LibraryScope,
    kind: LibraryKind,
    folderId: string,
    input: FolderRenameInput,
    signal?: AbortSignal,
  ): Promise<Folder>;
  searchDocuments(
    scope: LibraryScope,
    kind: LibraryKind,
    input?: LibrarySearchInput,
    signal?: AbortSignal,
  ): Promise<LibraryDocumentSearchResult>;
  moveDocuments(
    scope: LibraryScope,
    kind: LibraryKind,
    input: MoveInput,
    signal?: AbortSignal,
  ): Promise<MoveResult>;
  moveFolders(
    scope: LibraryScope,
    kind: LibraryKind,
    input: MoveInput,
    signal?: AbortSignal,
  ): Promise<MoveResult>;
  copyDocuments(
    scope: LibraryScope,
    kind: LibraryKind,
    input: LibraryCopyInput,
    signal?: AbortSignal,
  ): Promise<LibraryCopyResult>;
  folderDeleteCounts(
    scope: LibraryScope,
    kind: LibraryKind,
    folderId: string,
    signal?: AbortSignal,
  ): Promise<FolderDeleteCounts>;
  deleteFolder(
    scope: LibraryScope,
    kind: LibraryKind,
    folderId: string,
    input: FolderDeleteInput,
    signal?: AbortSignal,
  ): Promise<void>;
  deleteDocuments(
    scope: LibraryScope,
    kind: LibraryKind,
    input: DocumentsBulkDeleteInput,
    signal?: AbortSignal,
  ): Promise<BulkDeleteResult>;
  presets(signal?: AbortSignal): Promise<LibraryPresetList>;
  importPreset(
    presetId: string,
    input: LibraryPresetImportInput,
    signal?: AbortSignal,
  ): Promise<LibraryPresetImportResult>;
};

const invalidResponse = () =>
  new LibraryClientError(
    'MALFORMED_RESPONSE',
    null,
    'The server did not return a valid library response.',
  );
const unavailable = () =>
  new LibraryClientError(
    'NETWORK_OFFLINE',
    null,
    'The library is unavailable. Check your connection and try again.',
    { transport: true },
  );

function assertSameOrigin(baseUrl: string) {
  if (typeof window === 'undefined') return;
  const url = new URL(baseUrl, window.location.origin);
  if (url.origin !== window.location.origin || baseUrl.startsWith('//'))
    throw new Error('Library API baseUrl must be same-origin.');
}

async function errorFrom(response: Response) {
  const headerRequestId = response.headers.get('x-request-id');
  try {
    const parsed = ErrorResponseSchema.safeParse(await response.json());
    if (parsed.success)
      return new LibraryClientError(
        parsed.data.error.code,
        response.status,
        parsed.data.error.message,
        correlation(parsed.data.requestId ?? headerRequestId),
      );
  } catch {
    // Use the fixed safe malformed-response fallback below.
  }
  return new LibraryClientError(
    'MALFORMED_RESPONSE',
    response.status,
    'The server did not return a valid library response.',
    correlation(headerRequestId),
  );
}

export function createLibraryClient({
  baseUrl,
  fetch: fetcher,
}: {
  baseUrl: string;
  fetch?: typeof fetch;
}): LibraryApi {
  assertSameOrigin(baseUrl);
  const root = `${baseUrl.replace(/\/$/, '')}`;

  async function call<T>(
    path: string,
    schema: Parameters<typeof parseJsonResponse<T>>[1],
    init: {
      method?: string;
      body?: unknown;
      signal?: AbortSignal | undefined;
    } = {},
  ): Promise<T> {
    const response = await requestJson(
      `${root}${path}`,
      { ...init, ...(fetcher ? { fetch: fetcher } : {}) },
      unavailable,
    );
    if (!response.ok) throw await errorFrom(response);
    return parseJsonResponse(response, schema, invalidResponse);
  }

  const collection = (scope: LibraryScope, kind: LibraryKind) =>
    `/library/${scope}/${kind}`;
  const withQuery = (
    path: string,
    values: Record<string, string | number | undefined>,
  ) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(values))
      if (value !== undefined) query.set(key, String(value));
    const text = query.toString();
    return text ? `${path}?${text}` : path;
  };

  return {
    treeLevel(scope, kind, input = {}, signal) {
      return call(
        withQuery(`${collection(scope, kind)}/folders`, {
          folderId: input.folderId,
          sort: input.sort,
          cursor: input.cursor,
          limit: input.limit,
        }),
        FolderTreeLevelSchema,
        { signal },
      );
    },
    createFolder(scope, kind, input, signal) {
      return call(`${collection(scope, kind)}/folders`, FolderSchema, {
        method: 'POST',
        body: FolderCreateInputSchema.parse(input),
        signal,
      });
    },
    renameFolder(scope, kind, folderId, input, signal) {
      return call(
        `${collection(scope, kind)}/folders/${encodeURIComponent(folderId)}`,
        FolderSchema,
        { method: 'PATCH', body: FolderRenameInputSchema.parse(input), signal },
      );
    },
    searchDocuments(scope, kind, input = {}, signal) {
      return call(
        withQuery(`${collection(scope, kind)}/documents`, {
          query: input.query,
          type: input.type,
          cursor: input.cursor,
          limit: input.limit,
        }),
        LibraryDocumentSearchResultSchema,
        { signal },
      );
    },
    moveDocuments(scope, kind, input, signal) {
      return call(
        `${collection(scope, kind)}/documents/move`,
        MoveResultSchema,
        { method: 'POST', body: MoveInputSchema.parse(input), signal },
      );
    },
    moveFolders(scope, kind, input, signal) {
      return call(`${collection(scope, kind)}/folders/move`, MoveResultSchema, {
        method: 'POST',
        body: MoveInputSchema.parse(input),
        signal,
      });
    },
    copyDocuments(scope, kind, input, signal) {
      return call(
        `${collection(scope, kind)}/documents/copy`,
        LibraryCopyResultSchema,
        { method: 'POST', body: LibraryCopyInputSchema.parse(input), signal },
      );
    },
    folderDeleteCounts(scope, kind, folderId, signal) {
      return call(
        `${collection(scope, kind)}/folders/${encodeURIComponent(folderId)}/delete-counts`,
        FolderDeleteCountsSchema,
        { signal },
      );
    },
    deleteFolder(scope, kind, folderId, input, signal) {
      return call(
        `${collection(scope, kind)}/folders/${encodeURIComponent(folderId)}`,
        null,
        {
          method: 'DELETE',
          body: FolderDeleteInputSchema.parse(input),
          signal,
        },
      );
    },
    deleteDocuments(scope, kind, input, signal) {
      return call(
        `${collection(scope, kind)}/documents/delete`,
        BulkDeleteResultSchema,
        {
          method: 'POST',
          body: DocumentsBulkDeleteInputSchema.parse(input),
          signal,
        },
      );
    },
    presets(signal) {
      return call('/library/presets', LibraryPresetListSchema, { signal });
    },
    importPreset(presetId, input, signal) {
      return call(
        `/library/presets/${encodeURIComponent(presetId)}/import`,
        LibraryPresetImportResultSchema,
        {
          method: 'POST',
          body: LibraryPresetImportInputSchema.parse(input),
          signal,
        },
      );
    },
  };
}
