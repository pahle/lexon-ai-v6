/** RFC 9110 §13.1.2 weak comparison for If-None-Match — same implementation
 * as the chat module's etag helper; duplicated rather than cross-imported
 * because module boundaries forbid importing another domain module's
 * internals, and the function is fifteen lines of pure RFC logic. */
export function weakMatch(
  ifNoneMatch: string | undefined,
  etag: string,
): boolean {
  if (ifNoneMatch === undefined) return false;
  const stripWeak = (tag: string) =>
    tag.startsWith('W/') ? tag.slice(2) : tag;
  const target = stripWeak(etag.trim());
  return ifNoneMatch.split(',').some((candidate) => {
    const value = candidate.trim();
    if (value === '*') return true;
    if (value === '') return false;
    return stripWeak(value) === target;
  });
}
