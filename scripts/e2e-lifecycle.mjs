import {
  ChatLoadEvidenceError,
  collectChatLoadEvidence,
} from './chat-load-evidence.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { composeArgs, run } from './compose-runner.mjs';

// The compose-logs artifact must be captured before teardown: by the time a
// workflow step runs `docker compose logs` the owned stack is already down and
// the upload is an empty file. `composeArgs` keeps this to `lexon-e2e-*`.
export async function captureComposeLogs({
  project,
  files = [],
  env = process.env,
  target,
}) {
  const output = await run(
    'docker',
    composeArgs(project, ['logs', '--no-color'], files),
    { env, quiet: true, timeoutMs: 30_000 },
  );
  // The bounded combined tail is often dominated by chatty API request logs.
  // Keep a separately bounded PostgreSQL tail so a backend termination/OOM or
  // postmaster restart is not hidden when the API is the service that crashes.
  const postgresOutput = await run(
    'docker',
    composeArgs(
      project,
      ['logs', '--no-color', '--tail', '400', 'postgres'],
      files,
    ),
    { env, quiet: true, timeoutMs: 30_000 },
  ).catch(
    (error) =>
      `postgres log capture failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  await mkdir(dirname(target), { recursive: true });
  await writeFile(
    target,
    `${output}\n--- postgres service tail ---\n${postgresOutput}`,
  );
}

export function tagChatLoadStep(step, error) {
  if (error instanceof Error)
    try {
      error.chatLoadStep ??= step;
    } catch {
      // A non-extensible error keeps its default step.
    }
  throw error;
}

// K3 output contract: the step and error class always; the message only for
// ChatLoadEvidenceError, whose text is restricted to bound names and counts.
export function describeChatLoadFailure(error) {
  const step =
    error instanceof Error && typeof error.chatLoadStep === 'string'
      ? error.chatLoadStep
      : 'unknown';
  const className =
    error instanceof Error ? error.constructor.name : typeof error;
  const detail =
    error instanceof ChatLoadEvidenceError ? `: ${error.message}` : '';
  return `Chat SSE load E2E failed at ${step}: ${className}${detail}`;
}

export async function withOwnedStack(options) {
  if (!/^lexon-e2e-[a-f0-9]+(?:-[0-9]+)?$/.test(options.project))
    throw new Error('Invalid E2E project');
  // `keep` (the F4.1 visual dev loop) leaves a healthy stack running after a
  // successful exercise; a failed start or exercise is always torn down.
  let keep = options.keep === true;
  try {
    await options
      .start(options.signal)
      .catch((error) => tagChatLoadStep('start', error));
    if (options.signal?.aborted) throw new Error('E2E interrupted');
    const result = await options
      .exercise(options.signal)
      .catch((error) => tagChatLoadStep('exercise', error));
    if (options.captureChatLoad === true)
      try {
        return collectChatLoadEvidence(result);
      } catch (error) {
        // Preserve the rejected observations as an inspectable artifact: the
        // compose directory is removed during teardown, so without this copy
        // a validation failure destroys the only record of what the samples
        // actually contained.
        const evidenceDirectory =
          process.env.LEXON_CHAT_LOAD_EVIDENCE_DIR ||
          'test-results/f4-chat-load';
        await mkdir(evidenceDirectory, { recursive: true, mode: 0o700 }).catch(
          () => undefined,
        );
        await writeFile(
          `${evidenceDirectory}/chat-load-observations.rejected.json`,
          JSON.stringify(result),
          { mode: 0o600 },
        ).catch(() => undefined);
        tagChatLoadStep('validation', error);
      }
    return result;
  } catch (error) {
    keep = false;
    // The stack is still up here; after `down` its logs are unrecoverable. A
    // `start` failure means services never came up, so there is nothing to
    // capture — the spec's "on a failed exercise" boundary.
    if (
      options.captureLogs &&
      !(error instanceof Error && error.chatLoadStep === 'start')
    )
      await options
        .captureLogs()
        .catch(() => console.error('compose logs capture failed'));
    throw error;
  } finally {
    if (!keep)
      try {
        await options
          .down(options.project)
          .catch((error) => tagChatLoadStep('teardown', error));
      } finally {
        await options
          .remove(options.directory)
          .catch((error) => tagChatLoadStep('teardown', error));
      }
  }
}
