// F7 task 7 — the document-worker registry exposes the document processor
// registration point and resolves only document job types. Unknown or AI job
// types fail resolution exactly as the platform registry behaves.
import { expect, test } from 'vitest';
import { DocumentJobRegistry } from '../../src/modules/documents/index.js';

test('registerDocumentProcessor registers document.process.v1 exactly once', () => {
  const registry = new DocumentJobRegistry();
  const handler = {
    strategy: 'durable-step' as const,
    handle: async () => ({ kind: 'done' as const }),
  };
  registry.registerDocumentProcessor(handler);
  expect(registry.resolve('document.process.v1')).toBe(handler);
  expect(() => registry.registerDocumentProcessor(handler)).toThrow(
    'Duplicate job type',
  );
});

test('AI job types and unknown types fail resolution', () => {
  const registry = new DocumentJobRegistry();
  registry.registerDocumentProcessor({
    strategy: 'durable-step',
    handle: async () => ({ kind: 'done' as const }),
  });
  expect(() => registry.resolve('run.start.v1')).toThrow('Unknown job type');
  expect(() => registry.resolve('platform.noop.v1')).toThrow(
    'Unknown job type',
  );
  expect(() => registry.resolve('document.unknown.v1')).toThrow(
    'Unknown job type',
  );
});

test('the handler shape is validated like the platform registry', () => {
  const registry = new DocumentJobRegistry();
  expect(() =>
    registry.registerDocumentProcessor({
      strategy: 'durable-step',
      handle: undefined as never,
    }),
  ).toThrow('Invalid job registration');
});
