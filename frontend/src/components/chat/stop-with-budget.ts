/**
 * Bounds an SDK `chat.stop()` so a stuck or never-settling stop cannot gate
 * the canonical terminal reconcile. The wire tree is authoritative once it
 * shows no active run; waiting indefinitely for the SDK to agree leaves the
 * streamed flat parentage visible (run 46571385772, shard 2).
 *
 * Resolves when the stop settles or `budgetMs` elapses, whichever comes
 * first; rejections and synchronous throws are swallowed — the reconcile
 * proceeds regardless.
 */
export async function stopWithBudget(
  stop: () => Promise<unknown> | unknown,
  budgetMs: number,
): Promise<void> {
  let settled: Promise<void>;
  try {
    settled = Promise.resolve(stop()).then(
      () => undefined,
      () => undefined,
    );
  } catch {
    return;
  }
  await Promise.race([
    settled,
    new Promise<void>((resolve) => setTimeout(resolve, budgetMs)),
  ]);
}
