import { act } from 'react';
import { expect } from 'vitest';
import { settle } from '../render';

export async function click(el: Element) {
  await act(async () => (el as HTMLElement).click());
  await settle();
}

export async function typeInto(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const directCells = (row: Element) =>
  Array.from(row.children).filter((el) => el.tagName === 'TD') as HTMLElement[];

/**
 * The responsive table keeps one DOM tree across the breakpoint: desktop
 * cells remain mounted but display:none on mobile so stateful editors can
 * survive the crossing. Assert the visible mobile presentation in the first
 * cell, not the whole row's raw textContent, and prove the retained desktop
 * cells really are hidden. Tables whose rows open through DataTable's own
 * row action keep that final control visible.
 */
export function expectMobileRowPresentation(
  row: Element,
  expectedText: string,
  { autoOpenCell = false }: { autoOpenCell?: boolean } = {},
) {
  const cells = directCells(row);
  const presentation = cells[0];
  expect(presentation, 'mobile presentation cell').toBeDefined();
  expect(presentation!.className.split(/\s+/)).not.toContain('hidden');
  expect(presentation!.textContent).toBe(expectedText);
  const desktopCells = autoOpenCell ? cells.slice(1, -1) : cells.slice(1);
  expect(desktopCells.length, 'retained desktop cells').toBeGreaterThan(0);
  for (const cell of desktopCells)
    expect(
      cell.className.split(/\s+/),
      'desktop cell hidden on mobile',
    ).toContain('hidden');
  if (autoOpenCell) {
    const open = cells.at(-1);
    expect(open, 'automatic open-control cell').toBeDefined();
    expect(open!.className.split(/\s+/)).not.toContain('hidden');
  }
  return presentation!;
}

export async function key(el: Element, name: string) {
  await act(async () => {
    el.dispatchEvent(
      new KeyboardEvent('keydown', { key: name, bubbles: true }),
    );
  });
  await settle();
}

export const q = (root: ParentNode, selector: string) =>
  root.querySelector(selector);
export const byLabel = (root: ParentNode, label: string) =>
  root.querySelector(`[aria-label="${label}"]`) as HTMLElement | null;
export const byText = (root: ParentNode, tag: string, text: string) =>
  Array.from(root.querySelectorAll(tag)).find(
    (n) => n.textContent?.trim() === text,
  ) as HTMLElement | undefined;

const nameOf = (el: Element) => {
  const labelledBy = el.getAttribute('aria-labelledby');
  const byId = labelledBy
    ? labelledBy
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ')
    : '';
  return (
    el.getAttribute('aria-label') ||
    byId ||
    el.textContent ||
    el.getAttribute('title') ||
    ''
  ).trim();
};

/**
 * Accessibility rules that jsdom can check: accessible
 * names on buttons, links, checkboxes, inputs and menu items; column scope;
 * unique ids; valid roles. This stands in for axe-core, which is a dependency
 * of the root @axe-core/playwright only and cannot be imported from the
 * frontend package (module boundary); real axe, dark mode and
 * contrast are covered in Task 19.
 */
export function a11yViolations() {
  {
    const out: string[] = [];
    const named =
      'button, a[href], [role="checkbox"], [role="menuitem"], [role="menuitemcheckbox"], [role="tab"], input:not([type="hidden"])';
    for (const el of document.body.querySelectorAll(named))
      if (!el.closest('[aria-hidden="true"]') && !nameOf(el))
        out.push(`no accessible name: ${el.outerHTML.slice(0, 120)}`);
    for (const th of document.body.querySelectorAll('th'))
      if (!nameOf(th) || th.getAttribute('scope') !== 'col')
        out.push(`header without name or scope: ${th.outerHTML.slice(0, 120)}`);
    const ids = Array.from(document.body.querySelectorAll('[id]')).map(
      (n) => n.id,
    );
    for (const id of new Set(ids.filter((v, k) => ids.indexOf(v) !== k)))
      out.push(`duplicate id ${id}`);
    for (const el of document.body.querySelectorAll('img:not([alt])'))
      out.push(`img without alt: ${el.outerHTML.slice(0, 80)}`);
    for (const el of document.body.querySelectorAll('[role="tab"]'))
      if (!el.closest('[role="tablist"]')) out.push('tab outside tablist');
    return out;
  }
}
