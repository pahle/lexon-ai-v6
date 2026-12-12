import { z } from 'zod';
import { RuntimeConfigurationError } from '../../config/configuration-error.js';

// Compose maps an unset operator variable to an empty string; blank means unset.
const blankMeansUnset = <S extends z.ZodType>(schema: S) =>
  z.preprocess(
    (value) =>
      typeof value === 'string' && value.trim() === '' ? undefined : value,
    schema.optional(),
  );

const schema = z.object({
  TAVILY_API_KEY: blankMeansUnset(z.string()),
});

export interface WebresearchConfig {
  // Undefined when the deployment has no key: the feature is dark everywhere
  // (no Settings toggle, capability never granted) — never a boot failure.
  readonly tavilyApiKey: string | undefined;
}

export function readWebresearchConfig(
  env: Record<string, string | undefined>,
): WebresearchConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) throw new RuntimeConfigurationError(['TAVILY_API_KEY']);
  return { tavilyApiKey: parsed.data.TAVILY_API_KEY };
}
