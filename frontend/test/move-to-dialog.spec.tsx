import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Folder, FolderTreeLevel } from '@lexon/contracts';
import {
  MoveToDialog,
  type MoveItem,
} from '../src/components/folders/move-to-dialog';
import { render, settle, settleUntil } from './render';

const userId = '55555555-5555-4555-8555-555555555555';
const rootChild = '33333333-3333-4333-8333-333333333333';
const nested = '33333333-3333-4333-8333-333333333334';
const docA = '44444444-4444-4444-8444-444444444444';
const docB = '44444444-4444-4444-8444-444444444445';
const now = '2026-12-08T10:00:00.000Z';

const folder = (
  id: string,
  name: string,
  parentId: string | null = null,
): Folder => ({
  id,
  parentId,
  name,
  directDocumentCount: 1,
  createdByUserId: userId,
  createdAt: now,
  updatedAt: now,
});
const level = (folders: Folder[]): FolderTreeLevel => ({
  folder: null,
  breadcrumbs: [],
  folders,
  documents: { items: [], pageInfo: { nextCursor: null } },
});
const items: MoveItem[] = [
  { type: 'document', id: docA, name: 'First.pdf' },
  { type: 'document', id: docB, name: 'Second.pdf' },
];

function tree(node: React.ReactNode) {
  return (
    <QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>
  );
}
async function openDialog(
  over: Partial<Parameters<typeof MoveToDialog>[0]> = {},
) {
  const loadLevel = vi.fn(async (folderId?: string) =>
    folderId === rootChild
      ? level([folder(nested, 'Termination', rootChild)])
      : level([folder(rootChild, 'Precedents')]),
  );
  const onMove = vi.fn(async () => ({ succeeded: items, refused: [] }));
  const onOpenChange = vi.fn();
  const view = await render(
    tree(
      <MoveToDialog
        open
        onOpenChange={onOpenChange}
        items={items}
        containerLabel="Files"
        currentFolderId={null}
        loadLevel={loadLevel}
        createFolder={vi.fn()}
        onMove={onMove}
        {...over}
      />,
    ),
  );
  await settleUntil(
    () => document.body.textContent?.includes('Precedents') === true,
  );
  return { view, loadLevel, onMove, onOpenChange };
}
const click = async (el: Element) => {
  await act(async () =>
    el.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    ),
  );
  await settle();
};
const key = async (el: Element, keyValue: string) => {
  await act(async () =>
    el.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: keyValue,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  await settle();
};

afterEach(() => {
  document.body.innerHTML = '';
});

it('is keyboard-complete: arrows move, type-ahead chooses, Right expands, Enter selects, and the move executes', async () => {
  const { onMove, onOpenChange } = await openDialog();
  const treeEl = document.body.querySelector('[role="tree"]')!;
  await key(treeEl, 'ArrowDown');
  await key(treeEl, 'p');
  expect(
    document.body
      .querySelector('[role="tree"][aria-activedescendant]')
      ?.getAttribute('aria-activedescendant'),
  ).toContain(rootChild);
  await key(treeEl, 'ArrowRight');
  await settleUntil(
    () => document.body.textContent?.includes('Termination') === true,
  );
  await key(treeEl, 'ArrowDown');
  await key(treeEl, 'Enter');
  expect(
    document.body.querySelector('[data-move-destination]')?.textContent,
  ).toContain('Termination');
  const move = [...document.body.querySelectorAll('button')].find(
    (el) => el.textContent?.trim() === 'Move here',
  )!;
  await click(move);
  expect(onMove).toHaveBeenCalledWith(nested, items);
  await settleUntil(() => onOpenChange.mock.calls.length > 0);
});

it('surfaces per-item refusals and retries only the refused items', async () => {
  const refused = [
    {
      type: 'document' as const,
      id: docB,
      reason: 'target_not_accessible' as const,
    },
  ];
  const onMove = vi
    .fn()
    .mockResolvedValueOnce({ succeeded: [items[0]!], refused })
    .mockResolvedValueOnce({ succeeded: [items[1]!], refused: [] });
  await openDialog({ onMove });
  const root = document.body.querySelector(`[data-folder-picker-row="root"]`)!;
  await click(root);
  await click(
    [...document.body.querySelectorAll('button')].find(
      (el) => el.textContent?.trim() === 'Move here',
    )!,
  );
  await settleUntil(
    () => document.body.textContent?.includes('1 moved · 1 refused') === true,
  );
  expect(document.body.textContent).toContain('Second.pdf');
  expect(document.body.textContent).toContain(
    'target folder is not accessible',
  );
  const retry = [...document.body.querySelectorAll('button')].find(
    (el) => el.textContent?.trim() === 'Retry refused',
  )!;
  await click(retry);
  expect(onMove).toHaveBeenLastCalledWith(null, [items[1]!]);
});

it('creates a folder inline under the selected target and selects it', async () => {
  const created = folder('33333333-3333-4333-8333-333333333335', 'Created');
  const createFolder = vi.fn(async () => created);
  const loadLevel = vi.fn(async (folderId?: string) =>
    folderId === rootChild
      ? level([created])
      : level([folder(rootChild, 'Precedents')]),
  );
  await openDialog({ loadLevel, createFolder });
  const row = document.body.querySelector(
    `[data-folder-picker-row="${rootChild}"]`,
  )!;
  await click(row);
  await click(
    [...document.body.querySelectorAll('button')].find(
      (el) => el.textContent?.trim() === 'New folder',
    )!,
  );
  const input = document.body.querySelector(
    'input[aria-label="New folder name"]',
  ) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, 'Created');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input
      .closest('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await settleUntil(() => createFolder.mock.calls.length > 0);
  expect(createFolder).toHaveBeenCalledWith({
    name: 'Created',
    parentId: rootChild,
  });
  await settleUntil(
    () =>
      document.body
        .querySelector('[data-move-destination]')
        ?.textContent?.includes('Created') === true,
  );
});
