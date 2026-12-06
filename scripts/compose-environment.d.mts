export const root: string;
export function composeEnvironment(
  input: Record<string, string | undefined>,
  directory: string,
): Promise<Record<string, string>>;
export function localEnvironment(): Promise<Record<string, string | undefined>>;
