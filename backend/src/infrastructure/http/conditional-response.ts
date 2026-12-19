import type { Response } from 'express';

/** RFC 9110 §13.1.2 weak comparison for If-None-Match. Weak and strong
 * forms of the same opaque tag compare equal; list members are independent
 * and empty whitespace-only members carry no validator. */
export function ifNoneMatchMatches(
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

export type ConditionalResult<T> =
  | { notModified: true; etag: string }
  | { notModified: false; etag: string; body: T };

/** Apply the shared validator contract for conditional collection reads.
 * The framework owns the single write in passthrough mode: this helper only
 * sets status/headers and returns the body (or undefined for 304). It never
 * calls end/send/json, so a 304 cannot become a double-write. */
export function replyConditional<T>(
  res: Response,
  result: ConditionalResult<T>,
): T | undefined {
  res.setHeader('etag', result.etag);
  res.setHeader('cache-control', 'no-store');
  if (result.notModified) {
    res.status(304);
    return undefined;
  }
  return result.body;
}
