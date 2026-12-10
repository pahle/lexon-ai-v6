const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function value(args: unknown, key: string): unknown {
  return args !== null && typeof args === 'object' && !Array.isArray(args)
    ? (args as Record<string, unknown>)[key]
    : undefined;
}

function uuid(input: unknown): string | null {
  return typeof input === 'string' && UUID.test(input) ? input : null;
}

/** Zero-K1 lifecycle metadata for a memory proposal operation. The helper is
 * deliberately structural and never parses or copies content/reason/display;
 * malformed historical rows simply do not produce a memory lifecycle event. */
export function memoryProposalLifecycleMetadata(
  args: unknown,
  runId: string,
  operationId: string,
): Record<string, unknown> | null {
  const scope = value(args, 'scope');
  const operation = value(args, 'operation');
  if (scope !== 'user' && scope !== 'project') return null;
  if (operation !== 'add' && operation !== 'update') return null;
  const targetItemId = uuid(value(args, 'targetItemId'));
  if (operation === 'update' && !targetItemId) return null;
  if (operation === 'add' && targetItemId) return null;
  const projectId = uuid(value(args, 'projectId'));
  if (scope === 'project' && !projectId) return null;
  return {
    ...(scope === 'project' ? { scope, projectId } : { scope }),
    runId,
    operationId,
    operation,
    ...(targetItemId ? { targetItemId } : {}),
  };
}
