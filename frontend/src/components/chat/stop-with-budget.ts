/**
 * Bounds an SDK `chat.stop()` so a stuck or never-settling stop cannot gate
 * the canonical terminal reconcile. The wire tree is authoritative once it
 * shows no active run; waiting indefinitely for the SDK to agree leaves the
 * streamed flat parentage visible.
 *
 * The never-settling path is real, not synthetic — `ai` 4.0.163's
 * `AbstractChat#stop` (dist/index.js ~20703):
 *
 *   this.stop = async () => {
 *     this.activeStopCount++;
 *     this.stopGeneration++;
 *     try {
 *       const activeResumeRequest = this.activeResumeRequest;
 *       const activeResponse = this.activeResponse;
 *       for (const controller of this.pendingMessagePreparations)
 *         controller.abort();
 *       activeResumeRequest?.abortController.abort();
 *       activeResponse?.abortController.abort();
 *       await Promise.all([
 *         activeResumeRequest?.completionPromise,
 *         activeResponse?.completionPromise,
 *       ]);
 *       await this.jobExecutor.waitForIdle();
 *     } finally {
 *       this.activeStopCount--;
 *     }
 *   };
 *
 * `completionPromise` resolves when the stream machinery finishes; a stalled
 * or superseded stream leaves it pending forever.
 *
 * Resolves when the stop settles or `budgetMs` elapses, whichever comes
 * first; rejections and synchronous throws are reported, never thrown — the
 * reconcile proceeds regardless. The outcome feeds the
 * `[lexon:tree-poll] stop` forensic line.
 */
export type StopOutcome = 'resolved' | 'rejected' | 'thrown' | 'budget-expired';

export async function stopWithBudget(
  stop: () => Promise<unknown> | unknown,
  budgetMs: number,
): Promise<StopOutcome> {
  let settled: Promise<'resolved' | 'rejected'>;
  try {
    settled = Promise.resolve(stop()).then(
      () => 'resolved' as const,
      () => 'rejected' as const,
    );
  } catch {
    return 'thrown';
  }
  return Promise.race([
    settled,
    new Promise<'budget-expired'>((resolve) =>
      setTimeout(() => resolve('budget-expired'), budgetMs),
    ),
  ]);
}
