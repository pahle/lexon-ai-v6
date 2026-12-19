import { defineProject } from 'vitest/config';
export default defineProject({
  resolve: { alias: { '@': new URL('./src', import.meta.url).pathname } },
  test: {
    environment: 'jsdom',
    name: 'frontend',
    include: ['test/**/*.spec.tsx', 'test/states/**/*.spec.ts'],
    // Raw stylesheet imports are still CSS requests in Vite; without this
    // narrow inclusion Vitest replaces them with empty modules before the
    // asset plugin can expose the file text to static design-token guards.
    css: { include: [/globals\.css\?raw$/] },
  },
});
