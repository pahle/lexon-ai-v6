import type { TestProject } from 'vitest/node';

export default async function setup(project: TestProject) {
  const { prepareEvaluationInfrastructure } =
    await import('../../src/evaluation/index.js');
  const lease = await prepareEvaluationInfrastructure();
  project.provide('infrastructure', lease.descriptor);
  return lease.release;
}

declare module 'vitest' {
  interface ProvidedContext {
    infrastructure: import('../../src/evaluation/evaluation-contracts.js').EvaluationServices;
  }
}
