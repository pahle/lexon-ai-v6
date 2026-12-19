import { describe, expect, it } from 'vitest';
import { resolveListState } from '../../src/components/states';

describe('resolveListState grammar', () => {
  it.each([
    [
      { isPending: true, isError: true, itemCount: 0, filtered: false },
      'error',
    ],
    [{ isPending: true, isError: true, itemCount: 4, filtered: true }, 'error'],
    [
      { isPending: true, isError: false, itemCount: 0, filtered: false },
      'loading',
    ],
    [
      { isPending: true, isError: false, itemCount: 4, filtered: true },
      'loading',
    ],
    [
      { isPending: false, isError: true, itemCount: 0, filtered: false },
      'error',
    ],
    [
      { isPending: false, isError: true, itemCount: 4, filtered: true },
      'error',
    ],
    [
      { isPending: false, isError: false, itemCount: 0, filtered: true },
      'no-results',
    ],
    [
      { isPending: false, isError: false, itemCount: 0, filtered: false },
      'empty',
    ],
    [
      { isPending: false, isError: false, itemCount: 1, filtered: true },
      'ready',
    ],
    [
      { isPending: false, isError: false, itemCount: 1, filtered: false },
      'ready',
    ],
  ] as const)('%o resolves to %s', (input, expected) => {
    expect(resolveListState(input)).toBe(expected);
  });
});
