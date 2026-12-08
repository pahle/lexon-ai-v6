import { z } from 'zod';

const uuid = z.uuid();

// F7.2 task 4 — move wire contracts. This file is a disjoint addition scoped
// to the move operation family only: folder CRUD/tree, copy, delete and
// preset contracts land on parallel task branches and merge here. Nothing in
// a move payload may carry names, object keys or content — ids and closed
// reason codes only (spec section 6).

/** Server-side cap on bulk move resolution (spec section 8: caps are enforced
 * server-side regardless of the client). Matches the list pagination cap so a
 * full page can always move in one call. */
export const MOVE_IDS_MAX = 100;

/** Bulk move input for both container shapes and both object kinds. A null
 * target is the container root — this is also remove-from-folder; there is no
 * separate remove operation (spec Q5). Ids must be unique so every input id
 * accounts for exactly one outcome in the result. */
export const MoveInputSchema = z
  .strictObject({
    ids: z.array(uuid).min(1).max(MOVE_IDS_MAX),
    targetFolderId: uuid.nullable(),
  })
  .refine((input) => new Set(input.ids).size === input.ids.length, {
    message: 'ids must be unique',
  });
export type MoveInput = z.infer<typeof MoveInputSchema>;

/** Closed per-item refusal vocabulary. `not_found` covers items missing or
 * invisible inside the route container's namespace; `target_not_accessible`
 * covers target folders missing or invisible across the container boundary
 * (existence hiding is indistinguishable); `move_cross_container` is the
 * visible foreign-container target; `folder_depth_exceeded` and `move_cycle`
 * are the folder-tree structural refusals. */
export const MoveRefusalCodeSchema = z.enum([
  'not_found',
  'forbidden',
  'target_not_accessible',
  'move_cross_container',
  'folder_depth_exceeded',
  'move_cycle',
]);
export type MoveRefusalCode = z.infer<typeof MoveRefusalCodeSchema>;

export const MoveRefusalSchema = z.strictObject({
  id: uuid,
  reason: MoveRefusalCodeSchema,
});
export type MoveRefusal = z.infer<typeof MoveRefusalSchema>;

/** Bulk move result: never partial-silent. Every input id appears exactly
 * once — in `succeeded` or in `refused` — in input order, so optimistic UI
 * reverts can be keyed per item without guessing. */
export const MoveResultSchema = z.strictObject({
  succeeded: z.array(uuid),
  refused: z.array(MoveRefusalSchema),
});
export type MoveResult = z.infer<typeof MoveResultSchema>;
