import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'backend-integration',
    include: ['test/integration/tabular-usage-calibration.spec.ts'],
    exclude: [...configDefaults.exclude],
    globalSetup: [
      '../scripts/test/prepare-packages.ts',
      'test/setup/global-infrastructure.ts',
    ],
    testTimeout: 30000,
    hookTimeout: 60000,
    maxWorkers: 1,
    sequence: { groupOrder: 1 },
  },
});
