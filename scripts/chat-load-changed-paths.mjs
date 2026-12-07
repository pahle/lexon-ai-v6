// Resolves the changed paths for a push trigger. A force-push can orphan the
// event's `before` commit: once no ref points at it, a fresh clone never
// fetches the object (even with fetch-depth 0), so `git diff before head`
// fails in the workflow. The trigger already qualified server-side for the
// workflow to run at all, so the in-job check must degrade conservatively —
// falling back to the full head tree, the same posture as the zero-before
// branch-creation case — rather than throwing and falsely reporting the
// trigger as unqualified.
import { execFileSync } from 'node:child_process';

export function resolvePushChangedPaths({ before, head, cwd }) {
  const headTree = () =>
    execFileSync('git', ['ls-tree', '-r', '--name-only', head], {
      cwd,
      encoding: 'utf8',
    })
      .split(/\r?\n/u)
      .filter(Boolean);
  if (!before || /^0+$/.test(before)) return headTree();
  try {
    return execFileSync('git', ['diff', '--name-only', before, head], {
      cwd,
      encoding: 'utf8',
    })
      .split(/\r?\n/u)
      .filter(Boolean);
  } catch {
    return headTree();
  }
}
