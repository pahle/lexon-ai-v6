import {
  DocumentEditDecisionInputSchema,
  DocumentEditDecisionResultSchema,
  DocumentEditListResultSchema,
  EditorDraftSaveInputSchema,
  EditorLockHeartbeatInputSchema,
  EditorLockReleaseInputSchema,
  EditorLockSchema,
  EditorOpenResultSchema,
  EditorVersionCreateResultSchema,
  EditorVersionSaveInputSchema,
} from '@lexon/contracts';
import { parseJsonResponse, requestJson } from '@/lib/request-json';
import type { EditorApi } from './types';

class EditorClientError extends Error {
  constructor(readonly status: number | null) {
    super('The editor request could not be completed.');
    this.name = 'EditorClientError';
  }
}

const unavailable = () => new EditorClientError(null);

function binaryQuery(input: {
  readonly baseVersionId: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly conflictBranch?: boolean | undefined;
  readonly branchLabel?: string | undefined;
}) {
  const query = new URLSearchParams({
    baseVersionId: input.baseVersionId,
    sha256: input.sha256,
    sizeBytes: String(input.sizeBytes),
  });
  if (input.conflictBranch === true) query.set('conflictBranch', 'true');
  if (input.branchLabel !== undefined)
    query.set('branchLabel', input.branchLabel);
  return query.toString();
}

/** Shared browser binding for the canonical editor endpoint family. The base
 * path is already container-aware, so project and library callers use exactly
 * the same optimistic-lock, draft, version, edit-decision, and export wire
 * behavior. */
export function createEditorApi({
  basePath,
  fetch: fetcher = globalThis.fetch,
  contentUrl,
}: {
  readonly basePath: string;
  readonly fetch?: typeof fetch;
  readonly contentUrl?: (versionNumber: number) => string;
}): EditorApi {
  async function call<T>(
    path: string,
    schema: Parameters<typeof parseJsonResponse<T>>[1],
    method = 'GET',
    body?: unknown,
  ): Promise<T> {
    const response = await requestJson(
      `${basePath}${path}`,
      { fetch: fetcher, method, ...(body !== undefined ? { body } : {}) },
      unavailable,
    );
    if (!response.ok) throw new EditorClientError(response.status);
    return parseJsonResponse(response, schema, unavailable);
  }

  async function bytesRequest(
    path: string,
    method: string,
    bytes?: Uint8Array,
  ): Promise<Response> {
    const response = await fetcher(`${basePath}${path}`, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
      headers: bytes ? { 'content-type': 'application/octet-stream' } : {},
      ...(bytes ? { body: bytes as BodyInit } : {}),
    });
    if (!response.ok) throw new EditorClientError(response.status);
    return response;
  }

  return {
    openEditor: () => call('', EditorOpenResultSchema),
    downloadDraftBytes: async () => {
      const response = await bytesRequest('/draft', 'GET');
      return new Uint8Array(await response.arrayBuffer());
    },
    fetchBytes: async (url) => {
      const response = await fetcher(url, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new EditorClientError(response.status);
      return new Uint8Array(await response.arrayBuffer());
    },
    contentUrl: (versionNumber) =>
      contentUrl?.(versionNumber) ?? `${basePath}/content`,
    saveDraft: async (input) => {
      const metadata = EditorDraftSaveInputSchema.parse({
        baseVersionId: input.baseVersionId,
        sha256: input.sha256,
        sizeBytes: input.sizeBytes,
      });
      await bytesRequest(`/draft?${binaryQuery(metadata)}`, 'PUT', input.bytes);
    },
    saveVersion: async (input) => {
      const metadata = EditorVersionSaveInputSchema.parse({
        baseVersionId: input.baseVersionId,
        sha256: input.sha256,
        sizeBytes: input.sizeBytes,
        ...(input.conflictBranch === true ? { conflictBranch: true } : {}),
        ...(input.branchLabel !== undefined
          ? { branchLabel: input.branchLabel }
          : {}),
      });
      const response = await bytesRequest(
        `/versions?${binaryQuery(metadata)}`,
        'PUT',
        input.bytes,
      );
      return parseJsonResponse(
        response,
        EditorVersionCreateResultSchema,
        unavailable,
      );
    },
    acquireLock: () => call('/lock', EditorLockSchema, 'POST'),
    heartbeatLock: (leaseToken) =>
      call(
        '/lock/heartbeat',
        EditorLockSchema,
        'POST',
        EditorLockHeartbeatInputSchema.parse({ leaseToken }),
      ),
    releaseLock: async (leaseToken) => {
      await call(
        '/lock/release',
        null,
        'POST',
        EditorLockReleaseInputSchema.parse({ leaseToken }),
      );
    },
    forceReleaseLock: async () => {
      await call('/lock/force-release', null, 'POST');
    },
    exportUrl: (format) => `${basePath}/export?format=${format}`,
    listEdits: () => call('/edits', DocumentEditListResultSchema),
    decideEdit: (editId, input) =>
      call(
        `/edits/${encodeURIComponent(editId)}/decision`,
        DocumentEditDecisionResultSchema,
        'POST',
        DocumentEditDecisionInputSchema.parse(input),
      ),
  };
}
