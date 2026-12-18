import { z } from 'zod';

/** F13 deterministic eval report rows are score/verdict facts only. They must
 * never carry document text, questions, answers, reasoning, prompts, or raw
 * citation excerpts because those values are K1 in production. */
export const TabularEvalResultSchema = z.strictObject({
  caseId: z.string().regex(/^tabular-[a-z0-9-]+$/),
  passed: z.boolean(),
  score: z.number().min(0).max(1),
  checks: z.record(z.string(), z.boolean()),
});
export type TabularEvalResult = z.infer<typeof TabularEvalResultSchema>;

export function tabularEvalResult(
  caseId: string,
  checks: Record<string, boolean>,
): TabularEvalResult {
  const values = Object.values(checks);
  return TabularEvalResultSchema.parse({
    caseId,
    checks,
    passed: values.every(Boolean),
    score:
      values.length === 0 ? 0 : values.filter(Boolean).length / values.length,
  });
}
