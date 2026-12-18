/** F19 server-side projection of quick-action metadata for the Word surface.
 * The input rows are already tenant-scoped/hydrated by QuickActionsService;
 * this projection drops disabled rows and carries display/trigger metadata
 * only — never workflow instructions or implementation details. */
export function projectWordQuickActions(
  source: readonly {
    id: string;
    workflowId: string;
    workflowTitle: string;
    name: string;
    prompt: string | null;
    requiresDocument: boolean;
    enabled: boolean;
    sortOrder: number;
    [key: string]: unknown;
  }[],
) {
  return source
    .filter((item) => item.enabled)
    .map((item) => ({
      id: item.id,
      workflowId: item.workflowId,
      workflowTitle: item.workflowTitle,
      name: item.name,
      prompt: item.prompt,
      requiresDocument: item.requiresDocument,
      enabled: item.enabled,
      sortOrder: item.sortOrder,
      surface: 'word' as const,
    }));
}
