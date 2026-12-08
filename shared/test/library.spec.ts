import { expect, test } from 'vitest';
let uuidCounter = 0;
function randomUUID(): string {
  uuidCounter += 1;
  return `00000000-0000-4000-8000-${String(uuidCounter).padStart(12, '0')}`;
}

import {
  MOVE_IDS_MAX,
  MoveInputSchema,
  MoveRefusalCodeSchema,
  MoveResultSchema,
} from '../src/library.js';

// F7.2 task 4 — move wire contracts. The bulk input is one id list plus a
// nullable target (null is the container root, i.e. remove-from-folder); the
// result accounts for every input id exactly once, so clients can reconcile
// optimistic updates without guessing.

test('move input accepts a bulk id list with a nullable target folder', () => {
  const target = randomUUID();
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  expect(
    MoveInputSchema.safeParse({ ids, targetFolderId: target }).success,
  ).toBe(true);
  expect(MoveInputSchema.safeParse({ ids, targetFolderId: null }).success).toBe(
    true,
  );
  const parsed = MoveInputSchema.parse({ ids, targetFolderId: null });
  expect(parsed.targetFolderId).toBeNull();
});

test('move input rejects malformed, empty, oversized and duplicate id lists', () => {
  const target = randomUUID();
  const one = randomUUID();
  for (const invalid of [
    { ids: [], targetFolderId: target },
    { ids: [one], targetFolderId: target, extra: true },
    { ids: [one] },
    { ids: ['not-a-uuid'], targetFolderId: target },
    { ids: [one], targetFolderId: 'not-a-uuid' },
    { ids: [one, one], targetFolderId: target },
    {
      ids: Array.from({ length: MOVE_IDS_MAX + 1 }, () => randomUUID()),
      targetFolderId: target,
    },
  ])
    expect(MoveInputSchema.safeParse(invalid).success).toBe(false);
  expect(
    MoveInputSchema.safeParse({
      ids: Array.from({ length: MOVE_IDS_MAX }, () => randomUUID()),
      targetFolderId: null,
    }).success,
  ).toBe(true);
});

test('move refusal vocabulary is closed and the result carries ids only', () => {
  for (const reason of [
    'not_found',
    'forbidden',
    'target_not_accessible',
    'move_cross_container',
    'folder_depth_exceeded',
    'move_cycle',
  ])
    expect(MoveRefusalCodeSchema.safeParse(reason).success).toBe(true);
  for (const reason of ['deleted', 'unknown', 'cross_container', ''])
    expect(MoveRefusalCodeSchema.safeParse(reason).success).toBe(false);

  const id = randomUUID();
  const result = {
    succeeded: [randomUUID(), randomUUID()],
    refused: [{ id, reason: 'move_cycle' }],
  };
  expect(MoveResultSchema.safeParse(result).success).toBe(true);
  for (const invalid of [
    { ...result, succeeded: ['not-a-uuid'] },
    { ...result, refused: [{ id, reason: 'unknown' }] },
    { ...result, refused: [{ id, reason: 'move_cycle', name: 'secret' }] },
    { ...result, counts: 2 },
  ])
    expect(MoveResultSchema.safeParse(invalid).success).toBe(false);
});
