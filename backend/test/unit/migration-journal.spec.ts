import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

test('migration journal watermarks are strictly increasing and index-embedded', () => {
  const journal = JSON.parse(
    readFileSync(
      new URL('../../drizzle/meta/_journal.json', import.meta.url),
      'utf8',
    ),
  ) as { entries: Array<{ idx: number; tag: string; when: number }> };
  const violations: string[] = [];
  let previous = 0;
  for (const entry of journal.entries) {
    if (entry.when <= previous)
      violations.push(
        `${entry.tag} watermark ${entry.when} does not exceed ${previous}`,
      );
    if (entry.when % 10000 !== entry.idx)
      violations.push(
        `${entry.tag} watermark ${entry.when} does not end with index ${entry.idx}`,
      );
    if (entry.idx > 132 && entry.when <= 1793808001131)
      violations.push(
        `${entry.tag} watermark ${entry.when} cannot replay on databases carrying the originally published 0132 watermark`,
      );
    previous = entry.when;
  }
  expect(violations).toEqual([]);
});
