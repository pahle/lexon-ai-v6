/**
 * F19 task 5 dialog-callback shell entry: resolves the web origin from the
 * no-store runtime configuration, copies the state fragment into the web
 * handoff route, and redirects. No ticket material exists on this path — the
 * ticket is minted later by the web handoff page and returns exclusively
 * through the Dialog Origin message channel.
 */
import { resolveHandoffRedirect } from './callback-redirect.js';
import { loadRuntimeConfig } from '../config/runtime-config.js';

async function boot(): Promise<void> {
  const failure = document.getElementById('handoff-error');
  try {
    const config = await loadRuntimeConfig(globalThis.location.origin, fetch);
    const target = resolveHandoffRedirect({
      hash: globalThis.location.hash,
      webOrigin: config.webOrigin,
    });
    if (!target) throw new Error('Malformed handoff state');
    globalThis.location.replace(target);
  } catch {
    if (failure) failure.hidden = false;
  }
}

void boot();
