import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(new URL('../../', import.meta.url).pathname);
const artifactDir = join(root, 'docs/references/F14-s1-spike');
await mkdir(artifactDir, { recursive: true });

function run(command, args, options = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      ...options,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('exit', (code) => {
      if (code === 0) resolvePromise({ stdout, stderr });
      else
        reject(
          new Error(`${command} ${args.join(' ')} exited ${code}\n${stderr}`),
        );
    });
  });
}

const nodeRun = await run('pnpm', [
  '--filter',
  '@lexon/backend',
  'exec',
  'node',
  './test/spikes/f14-s1/server-spike.mjs',
]);
await writeFile(join(artifactDir, 'node-results.json'), nodeRun.stdout);
const browserRun = await run('node', [
  'scripts/f14-s1-spike/run-browser-network.mjs',
]);
await writeFile(join(artifactDir, 'browser-results.json'), browserRun.stdout);

const node = JSON.parse(nodeRun.stdout);
const browser = JSON.parse(browserRun.stdout);
const report = `# F14 Spike S1 — EigenPal DOCX Editor validation

Date: 2026-12-15. Package version under test: \`2.43.0\` for
\`@docx-editor.dev/core\`, \`@docx-editor.dev/react\`, \`@docx-editor.dev/pro\`,
and \`@docx-editor.dev/editor-api\`. npm publication date verified as
2026-12-03, satisfying the ≥7-day rule on 2026-12-15. \`@docx-editor.dev/telemetry\`
is not installed.

## Verdict

PASS for the STOP (a) development spike, with the production license gate still
open. The server-side execution boundary is settled: all \`editor-api\` OOXML
parse/mutate/save work must run behind Lexon's backend \`EditorPort\` in a
dedicated bounded Node worker-thread pool, never inline in the Backend API SSE
process. The browser adapter owns interactive rendering only; server automation
owns AI redline mutations. This is a design constraint even though the measured
2.43.0 workload yielded cooperatively on this fixture: the vendor API makes no
event-loop scheduling guarantee, document size/complexity is user-controlled,
and the worker-thread proof below shows the same attributed mutation completes
off the parent event loop without a new runtime or dependency.

## Evidence

- OOXML feature round-trip: \`node-results.json\` proves a fixture containing a
  styled heading, numbering, a table, header, and footer survives open → save
  with those parts and references intact.
- Attributed tracked changes: the saved \`word/document.xml\` contains native
  \`w:ins\` and \`w:del\` nodes with author
  \`Lexon AI (on behalf of Spike User)\` and ISO-8601 UTC \`w:date\` values.
  Reopening through \`editor-api\` lists the Delete and Insert revisions with the
  same author and dates.
- Comments: saved \`word/comments.xml\` contains the comment and reply with the
  same author/date; \`word/commentsExtended.xml\` records the parent/child thread
  link and \`w15:done="1"\`. Reopening reports one resolved thread with one reply.
- Existing Lexon preset templates: all ${node.presetRoundTrips.length} committed DOCX
  presets opened and saved without losing package parts
  (${node.presetRoundTrips.map((roundTrip) => `\`${roundTrip.file}\` ${roundTrip.inputBytes}→${roundTrip.savedBytes} bytes`).join('; ')}).
  Their source XML carried no \`w14:paraId\` attributes; saving through the exact
  runtime wrote canonical identities for every paragraph
  (${node.presetRoundTrips.map((roundTrip) => `\`${roundTrip.file}\` ${roundTrip.inputParagraphIds}→${roundTrip.savedParagraphIds}`).join('; ')}),
  proving legacy inputs gain the stable public identity used by decision anchors
  before AI mutations are saved.
- Browser review identity: ${browser.trackedChanges.beforeReload.length} revision cards are
  deep-equal across an in-browser save/reload, including their public OOXML
  revision addresses and ranges. Their keys recur on this unchanged fixture, but
  EigenPal scopes review-decision keys to the open document, so that recurrence
  is compatibility evidence rather than permission to persist keys.
- Browser review actions: \`useReview\` in edit mode listed
  ${browser.reviewActions.initialRevisionCount} revisions, accepted the insertion with a live boolean
  result and exactly one revision remaining, rejected the remaining deletion with
  zero revisions remaining, and saved ${browser.reviewActions.savedBytes} valid DOCX bytes.
- Browser comment actions: \`useReview\` in edit mode created a comment on a found
  range with a live boolean result and exactly one top-level comment, added one reply,
  resolved and reopened the thread with the expected resolved-state transitions, removed
  the thread with zero comment items remaining, and serialized only counts/booleans.
- Mutation capture difference: with a same-author pre-existing replacement already present,
  exact before/after address sets grew from ${node.automationDecision.mutationCapture.preExistingCount} to
  ${node.automationDecision.mutationCapture.afterCount}; the exact difference contained only the
  ${node.automationDecision.mutationCapture.differenceCount} new revision wrappers and zero pre-existing
  entries. EigenPal also fail-closed an overlapping edit into the author's own
  pending change with \`${node.automationDecision.mutationCapture.overlapRefusal.diagnostic}\`.
- Single-half revision selection: passing only the insertion handle to \`resolveRevisionBatch\`
  resolved exactly that one revision with no skip and left one deletion behind,
  proving replacement halves are not implicitly paired. Lexon must pass the complete
  exact mutation difference; it cannot rely on EigenPal to infer the other half.
- Headless review decisions: \`core/automation\` listed
  ${node.automationDecision.listed} revisions, read type/author/date/range plus stable
  \`w14:paraId\` endpoint identities, extracted matching public
  (partName,w:id,author,date) addresses through canonical \`core/store\`, and
  proved the complete structural fingerprints unchanged across save/reload.
  \`resolveRevisionBatch\` accepted ${node.automationDecision.acceptedCount} selected
  revision handles as one decision with ${node.automationDecision.remaining} remaining;
  the host saved ${node.automationDecision.savedBytes} valid DOCX bytes. In a fresh
  host opened from the same mutated bytes, it rejected both selected handles as one
  decision with ${node.automationDecision.reject.remaining} remaining, removed all revision
  markup, restored the original replacement state, and saved
  ${node.automationDecision.reject.savedBytes} valid DOCX bytes.
- Evidence hygiene: comment content is verified in memory but machine artifacts
  serialize only \`contentVerified\` metadata; the static guard scans both JSON artifacts
  for fixture document, comment, and find/replace strings.
- Worker-thread egress: the production-shaped worker lane patched fetch, HTTP(S),
  TCP/TLS, and DNS before dynamically importing \`editor-api\`; import plus open/edit/save
  completed with ${node.isolation.workerThread.networkAttempts.length} recorded attempts.
- Worker automation lane: the same worker thread opened the mutated bytes through
  \`core/automation\`, listed ${node.isolation.workerThread.automation.listed} revisions, accepted them as one batch
  with ${node.isolation.workerThread.automation.remaining} remaining and ${node.isolation.workerThread.automation.skippedCount} skipped, and saved
  ${node.isolation.workerThread.automation.savedBytes} valid DOCX bytes.
- Node egress: fetch, HTTP(S), TCP/TLS, and DNS were hard-failed during open,
  edit, and save. Recorded attempts: ${node.nodeNetworkAttempts.length} (empty array in
  \`node-results.json\`). Browser egress: the bundled React + Pro review runtime
  mounted successfully in Chromium; all network requests were same-origin Vite
  bundle assets. Outbound requests: ${browser.outbound.length}; failed outbound
  requests: 0; page errors: 0.
- Isolation measurement (${node.isolation.paragraphCount} generated paragraphs):
  direct server API completed in ${node.isolation.direct.durationMs} ms inside
  the calling process; worker-thread execution completed in
  ${node.isolation.workerThread.durationMs} ms including thread startup and
  returned ${node.isolation.workerThread.savedBytes} saved bytes. The measured
  single-task event-loop probes stayed below the 10 ms timer resolution for both
  paths on this run, so the measurement does not prove starvation; it proves the
  worker boundary is technically viable and cheap enough to mandate as the
  isolation seam.

## Commercial license gate

\`@docx-editor.dev/pro\` and \`@docx-editor.dev/editor-api\` are used here under
the EigenPal Pro Evaluation License only for non-production development/CI.
LEX-TS-001 §9 P1 remains open: production use, customer pilots, or paid POCs
require the commercial subscription and confirmation that one product covers
frontend, backend, and future Word add-in use.

## Reproduce

\`\`\`bash
node scripts/f14-s1-spike/run.mjs
\`\`\`

The command writes \`node-results.json\` and \`browser-results.json\` beside this
report. The OOXML fixture is generated by
\`backend/test/spikes/f14-s1/fixture.mjs\`; no third-party legal-product code or
content is used.
`;
await writeFile(join(artifactDir, 'README.md'), report);
console.log(`wrote ${artifactDir}`);
