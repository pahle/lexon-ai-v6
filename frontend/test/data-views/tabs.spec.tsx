import { afterEach, expect, test } from 'vitest';
import { useState } from 'react';
import { DataTabs } from '../../src/components/data-views';
import { render } from '../render';
import { key } from './helpers';

afterEach(() => {
  document.body.innerHTML = '';
});

function Harness() {
  const [value, setValue] = useState('one');
  return (
    <DataTabs
      value={value}
      onChange={setValue}
      tabs={[
        { value: 'one', label: 'One' },
        { value: 'two', label: 'Two' },
        { value: 'three', label: 'Three' },
      ]}
    />
  );
}

test('tabs use roving focus with explicit refs, arrows wrap, and Home/End jump', async () => {
  const view = await render(<Harness />);
  const tabs = () => [...view.container.querySelectorAll('[role="tab"]')];
  expect(tabs().map((tab) => tab.getAttribute('tabindex'))).toEqual([
    '0',
    '-1',
    '-1',
  ]);
  await key(tabs()[0]!, 'ArrowRight');
  expect(tabs()[1]!.getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(tabs()[1]);
  expect(tabs().map((tab) => tab.getAttribute('tabindex'))).toEqual([
    '-1',
    '0',
    '-1',
  ]);
  await key(tabs()[1]!, 'End');
  expect(tabs()[2]!.getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(tabs()[2]);
  await key(tabs()[2]!, 'ArrowRight');
  expect(tabs()[0]!.getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(tabs()[0]);
  await key(tabs()[0]!, 'Home');
  expect(tabs()[0]!.getAttribute('aria-selected')).toBe('true');
  await key(tabs()[0]!, 'ArrowLeft');
  expect(tabs()[2]!.getAttribute('aria-selected')).toBe('true');
});
