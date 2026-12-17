import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    name: 'word-add-in',
    include: ['test/**/*.spec.ts'],
    environment: 'node',
  },
});
