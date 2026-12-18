import type { QuickAction } from './state-machine.js';

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Client-side fail-closed projection of the server-supplied Word quick-action
 * envelope. Entries whose server eligibility is not exactly `word` are never
 * rendered, even if a compromised/buggy response includes them. */
export function quickActionsFromWordResponse(body: unknown): QuickAction[] {
  const root = record(body);
  const items = Array.isArray(root?.['items']) ? root['items'] : [];
  const actions: QuickAction[] = [];
  for (const value of items) {
    const item = record(value);
    if (
      !item ||
      item['surface'] !== 'word' ||
      item['enabled'] !== true ||
      typeof item['id'] !== 'string' ||
      typeof item['name'] !== 'string'
    )
      continue;
    const prompt =
      typeof item['prompt'] === 'string' && item['prompt'].length > 0
        ? item['prompt']
        : typeof item['workflowTitle'] === 'string'
          ? item['workflowTitle']
          : '';
    if (!prompt) continue;
    actions.push({
      id: item['id'],
      label: item['name'],
      prompt,
      surfaces: ['word'],
    });
  }
  return actions;
}
