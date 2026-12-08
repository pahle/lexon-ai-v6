// F7 task 11 — document list polling. The poll contract: the first fetch
// carries no If-None-Match; every later fetch sends the stored weak ETag
// and a 304 keeps the cached page. Polling starts near 2s and backs off
// toward 10s, runs only while at least one visible row is nonterminal
// (uploaded/scanning/validating/extracting/chunking), stops when all rows
// are terminal or the list is empty, and stops on unmount — no timer
// leaks. invalidate() drops the tag and refetches immediately so a
// mutation or a fresh upload is visible without waiting out the backoff.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DocumentPage, DocumentVersionStatus } from '@lexon/contracts';
import type { DocumentsApi } from '../../../lib/documents-api';

const INITIAL_INTERVAL_MS = 2_000;
const MAX_INTERVAL_MS = 10_000;
const BACKOFF_FACTOR = 1.5;

const TERMINAL: ReadonlySet<DocumentVersionStatus> = new Set([
  'ready',
  'failed',
  'blocked',
]);

// F7.1 task 13 — enrichment continues after the pipeline reaches ready:
// OCR queued/waiting/running and a preparing preview are nonterminal for
// polling purposes, or a scan-heavy list would freeze mid-read. The cadence
// is unchanged — the same conditional fetch backs off 2s toward 10s, and
// the server throttles OCR progress writes into the ETag stream.
const OCR_IN_FLIGHT: ReadonlySet<string> = new Set([
  'queued',
  'waiting_capacity',
  'running',
]);

function hasNonTerminalRow(
  page: {
    items: Array<{
      currentVersion: {
        status: DocumentVersionStatus;
        ocrState: string;
        previewState: string;
      } | null;
    }>;
  } | null,
): boolean {
  if (!page) return false;
  return page.items.some((item) => {
    const version = item.currentVersion;
    if (version === null) return false;
    if (!TERMINAL.has(version.status)) return true;
    if (version.status !== 'ready') return false;
    return (
      OCR_IN_FLIGHT.has(version.ocrState) ||
      version.previewState === 'preparing'
    );
  });
}

export interface DocumentPolling {
  readonly page: DocumentPage | null;
  readonly loading: boolean;
  readonly invalidate: () => void;
}

export function useDocumentPolling(
  client: DocumentsApi,
  projectId: string,
  enabled = true,
): DocumentPolling {
  const [page, setPage] = useState<DocumentPage | null>(null);
  const [loading, setLoading] = useState(true);
  const pageRef = useRef<DocumentPage | null>(null);
  const etagRef = useRef<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const intervalRef = useRef(INITIAL_INTERVAL_MS);
  const aliveRef = useRef(true);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const fetchOnce = useCallback(
    async (dropEtag: boolean) => {
      if (!enabled) {
        setLoading(false);
        return;
      }
      if (dropEtag) etagRef.current = null;
      try {
        const result = await client.list(
          projectId,
          {},
          etagRef.current === null ? {} : { ifNoneMatch: etagRef.current },
        );
        if (!aliveRef.current) return;
        if (!result.notModified) {
          pageRef.current = result.page;
          setPage(result.page);
          etagRef.current = result.etag;
        }
      } catch {
        // A failed poll keeps the cached page; the next tick retries.
      } finally {
        if (aliveRef.current) setLoading(false);
      }
    },
    [client, projectId, enabled],
  );

  const scheduleNext = useCallback(() => {
    if (!aliveRef.current) return;
    if (!hasNonTerminalRow(pageRef.current)) return;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      intervalRef.current = Math.min(
        MAX_INTERVAL_MS,
        Math.round(intervalRef.current * BACKOFF_FACTOR),
      );
      void fetchOnce(false).then(scheduleNext);
    }, intervalRef.current);
  }, [fetchOnce]);

  useEffect(() => {
    aliveRef.current = true;
    void fetchOnce(false).then(scheduleNext);
    return () => {
      aliveRef.current = false;
      clearTimer();
    };
  }, [fetchOnce, scheduleNext, clearTimer]);

  const invalidate = useCallback(() => {
    if (!aliveRef.current) return;
    clearTimer();
    intervalRef.current = INITIAL_INTERVAL_MS;
    void fetchOnce(true).then(scheduleNext);
  }, [fetchOnce, scheduleNext, clearTimer]);

  return { page, loading, invalidate };
}

export interface FolderTreePolling {
  readonly level: import('@lexon/contracts').FolderTreeLevel | null;
  readonly loading: boolean;
  readonly invalidate: () => void;
}

/** Polls one matter folder level while any visible document is nonterminal.
 * Folder-tree responses do not yet carry the list endpoint's weak ETag, so
 * correctness deliberately wins here: this hook refetches the level on the
 * same 2s→10s cadence instead of inventing a backend protocol. */
export function useFolderTreePolling(
  client: DocumentsApi,
  projectId: string,
  folderId: string | undefined,
  enabled = true,
): FolderTreePolling {
  const [level, setLevel] = useState<
    import('@lexon/contracts').FolderTreeLevel | null
  >(null);
  const [loading, setLoading] = useState(true);
  const levelRef = useRef<import('@lexon/contracts').FolderTreeLevel | null>(
    null,
  );
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const intervalRef = useRef(INITIAL_INTERVAL_MS);
  const aliveRef = useRef(true);
  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);
  const fetchOnce = useCallback(async () => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    try {
      const result = await client.folderTree(
        projectId,
        {
          ...(folderId ? { folderId } : {}),
          sort: 'uploaded',
          limit: 50,
        },
        new AbortController().signal,
      );
      if (!aliveRef.current) return;
      levelRef.current = result;
      setLevel(result);
    } catch {
      // Keep the last level; the next tick retries.
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  }, [client, projectId, folderId, enabled]);
  const scheduleNext = useCallback(() => {
    if (!aliveRef.current || !enabled) return;
    const documents = levelRef.current?.documents ?? null;
    if (!hasNonTerminalRow(documents)) return;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      intervalRef.current = Math.min(
        MAX_INTERVAL_MS,
        Math.round(intervalRef.current * BACKOFF_FACTOR),
      );
      void fetchOnce().then(scheduleNext);
    }, intervalRef.current);
  }, [fetchOnce, enabled]);
  useEffect(() => {
    aliveRef.current = true;
    levelRef.current = null;
    setLevel(null);
    setLoading(true);
    intervalRef.current = INITIAL_INTERVAL_MS;
    void fetchOnce().then(scheduleNext);
    return () => {
      aliveRef.current = false;
      clearTimer();
    };
  }, [fetchOnce, scheduleNext, clearTimer]);
  const invalidate = useCallback(() => {
    if (!aliveRef.current) return;
    clearTimer();
    intervalRef.current = INITIAL_INTERVAL_MS;
    void fetchOnce().then(scheduleNext);
  }, [fetchOnce, scheduleNext, clearTimer]);
  return { level, loading, invalidate };
}
