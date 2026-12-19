export type EvaluationOutcomeState =
  'passed' | 'failed' | 'pending' | 'not_reached';

export interface EvaluationCaseOutcome {
  readonly transport: EvaluationOutcomeState;
  readonly assertion: EvaluationOutcomeState;
}

/** Classifies the two independent failure axes required for edit-document
 * evaluation evidence. Provider authentication/availability failures mean the
 * product assertions never ran; a completed deterministic transport with a
 * zero score is the product assertion failing. */
export function editDocumentOutcome(input: {
  readonly status:
    'completed' | 'failed' | 'cancelled' | 'awaiting_approval' | 'unknown';
  readonly safeCode: string | null;
  readonly score: 0 | 1;
}): EvaluationCaseOutcome {
  const transportFailed =
    input.safeCode === 'AI_PROVIDER_UNAVAILABLE' ||
    input.safeCode === 'AI_PROVIDER_AUTH';
  if (transportFailed) return { transport: 'failed', assertion: 'not_reached' };
  if (input.safeCode === 'AI_BUDGET_EXCEEDED')
    return { transport: 'not_reached', assertion: 'not_reached' };
  if (input.status === 'awaiting_approval' || input.status === 'unknown')
    return { transport: 'passed', assertion: 'pending' };
  return {
    transport: 'passed',
    assertion: input.score === 1 ? 'passed' : 'failed',
  };
}
