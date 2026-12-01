import { useCallback, useEffect, useRef } from 'react';

const URGENT_MS = 1_000;
const CALM_MS = 5_000;
const FAILURE_THRESHOLD = 5;

export interface TreePollingResult {
  /** The validator tag the last response carried; stored and resent as If-None-Match. */
  readonly etag?: string | null;
}

export interface TreePollingOptions {
  readonly fetchTree: (
    signal: AbortSignal,
    ifNoneMatch: string | undefined,
  ) => Promise<TreePollingResult | void>;
  readonly isUrgent: () => boolean;
  readonly onFailures: (count: number) => void;
  readonly now?: () => number;
  /** Polling runs only while true (default true). */
  readonly enabled?: boolean;
  /** Resets the stored validator tag when it changes (the chat id). */
  readonly resetKey?: string;
  /**
   * The validator the latest non-poll tree write carried (the initial GET).
   * When it changes, the stored tag resets to it — a tag never outlives the
   * tree it describes; a write with no tag clears it entirely.
   */
  readonly seedEtag?: string | null;
}

/**
 * Polls the canonical chat tree: 1 s while urgent, else 5 s; paused while the
 * tab is hidden; one immediate fetch when it becomes visible or focused; a new
 * fetch aborts the previous one.
 */
export function useTreePolling(options: TreePollingOptions): {
  refreshNow(): void;
} {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const refreshNowRef = useRef<() => void>(() => undefined);
  const enabled = options.enabled ?? true;
  const resetKey = options.resetKey;
  const seedEtag = options.seedEtag;

  useEffect(() => {
    if (!enabled) {
      // The loop is off, but explicit refreshes (stream events, the
      // run-end transition) still expect a real fetch — a no-op here
      // silently drops the one call that ends the flat-parentage window.
      refreshNowRef.current = () =>
        void optionsRef.current.fetchTree(
          new AbortController().signal,
          undefined,
        );
      return;
    }
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    let failures = 0;
    let lastEtag: string | undefined = seedEtag ?? undefined;

    const hidden = () => document.visibilityState === 'hidden';
    const clearTimer = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    };
    const schedule = () => {
      clearTimer();
      if (!active || hidden()) return;
      timer = setTimeout(
        () => void run(),
        optionsRef.current.isUrgent() ? URGENT_MS : CALM_MS,
      );
    };
    const run = async () => {
      clearTimer();
      controller?.abort();
      const mine = new AbortController();
      controller = mine;
      try {
        const result = await optionsRef.current.fetchTree(
          mine.signal,
          lastEtag,
        );
        if (mine.signal.aborted) return;
        if (result?.etag !== undefined && result.etag !== null)
          lastEtag = result.etag;
        failures = 0;
      } catch {
        if (mine.signal.aborted) return;
        failures += 1;
        if (failures >= FAILURE_THRESHOLD) {
          optionsRef.current.onFailures(failures);
        }
      }
      if (controller === mine) schedule();
    };
    const onVisibility = () => {
      if (hidden()) {
        clearTimer();
        controller?.abort();
        controller = undefined;
      } else {
        void run();
      }
    };
    const onFocus = () => {
      if (!hidden()) void run();
    };

    refreshNowRef.current = () => void run();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    schedule();
    return () => {
      active = false;
      clearTimer();
      controller?.abort();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      refreshNowRef.current = () => undefined;
    };
  }, [enabled, resetKey, seedEtag]);

  const refreshNow = useCallback(() => refreshNowRef.current(), []);
  return { refreshNow };
}
