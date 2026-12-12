import { expect, test } from 'vitest';
import {
  firstPlaceholderRange,
  insertTemplate,
} from '../src/lib/starter-templates';

test('firstPlaceholderRange finds the first bracketed span', () => {
  expect(firstPlaceholderRange('Explain Article [number] of [law]')).toEqual({
    start: 16,
    end: 24,
  });
  expect(
    firstPlaceholderRange('Explain Article [number] of [law]', 24),
  ).toEqual({ start: 28, end: 33 });
  expect(firstPlaceholderRange('no brackets')).toBeNull();
  expect(firstPlaceholderRange('open [bracket')).toBeNull();
});

test('insertTemplate selects the first placeholder and appends on a new line', () => {
  const t = 'Explain Article [number] of [law]';
  expect(insertTemplate('', t)).toEqual({
    text: t,
    selection: { start: 16, end: 24 },
  });
  expect(insertTemplate('  \n ', t)).toEqual({
    text: t,
    selection: { start: 16, end: 24 },
  });
  expect(insertTemplate('Draft', t)).toEqual({
    text: `Draft\n${t}`,
    selection: { start: 22, end: 30 },
  });
  expect(insertTemplate('', 'No placeholder.')).toEqual({
    text: 'No placeholder.',
    selection: null,
  });
});
