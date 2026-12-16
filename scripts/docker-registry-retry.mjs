const DEFAULT_DELAYS_MS = [15_000, 30_000, 60_000, 120_000];
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Docker Hub token endpoints currently surface both abuse-rate 429s and
 * intermittent unauthenticated 401s. Those are the only failures safe to
 * retry: compiler/build errors are deterministic and must fail fast. */
export function isDockerRegistryThrottle(error) {
  const text = error instanceof Error ? error.message : String(error);
  return (
    text.includes('auth.docker.io/token') &&
    (text.includes('429 Too Many Requests') ||
      text.includes('401 Unauthorized'))
  );
}

export async function retryDockerRegistryThrottle(
  operation,
  { delayMs = DEFAULT_DELAYS_MS, sleep = defaultSleep } = {},
) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= delayMs.length || !isDockerRegistryThrottle(error))
        throw error;
      const delay = delayMs[attempt];
      console.error(
        `Docker Hub token request was throttled or rejected; retrying container build in ${Math.ceil(delay / 1000)}s (attempt ${attempt + 2}/${delayMs.length + 1})`,
      );
      await sleep(delay);
    }
  }
}
