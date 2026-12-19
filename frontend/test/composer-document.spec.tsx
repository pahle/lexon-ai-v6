import { act, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  ComposerDocumentChip,
  ComposerDocumentPicker,
} from '../src/components/chat/composer-document';
import { ChatView } from '../src/components/chat/chat-view.js';
import { render, settle, settleUntil } from './render';

const documentOptionsSpy = vi.hoisted(() => vi.fn());

// The picker intentionally resolves its own client through the public module
// factory; mocking that factory keeps the picker's data proof honest without
// disturbing the injected conversation client ChatView receives as a prop.
vi.mock('../src/lib/chat-client.js', () => ({
  createChatClient: () => ({ documentOptions: documentOptionsSpy }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/workspace',
}));
vi.mock('../src/lib/chat-title-invalidation.js', () => ({
  subscribeToChatInvalidations: () => () => {},
}));
vi.mock('../src/components/shell/workspace-provider.js', () => ({
  useWorkspace: () => ({
    setChatTitle: vi.fn(),
    chatTitleRefreshVersion: 0,
  }),
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

beforeEach(() => {
  documentOptionsSpy.mockReset();
  vi.stubGlobal(
    'ResizeObserver',
    class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

function wrapped(node: ReactNode) {
  return (
    <QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>
  );
}


it('offers upload from computer beside existing document picking', async () => {
  documentOptionsSpy.mockResolvedValue([]);
  const onUploadFiles = vi.fn();
  const view = await render(
    <ComposerDocumentPicker
      selectedDocument={null}
      onChange={() => undefined}
      onUploadFiles={onUploadFiles}
    />,
  );
  try {
    const attach = view.container.querySelector<HTMLButtonElement>(
      '[data-composer-attach]',
    )!;
    await act(async () => {
      attach.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settle();
    const upload = [...view.container.querySelectorAll('button')].find(
      (button) => button.textContent?.includes('Upload from computer'),
    );
    expect(upload).toBeTruthy();
    const input = view.container.querySelector<HTMLInputElement>(
      'input[type="file"]',
    )!;
    expect(input.getAttribute('accept')).toBe(
      '.pdf,.docx,.doc,.png,.jpg,.jpeg,.tif,.tiff',
    );
    const file = new File(['%PDF'], 'contract.pdf', {
      type: 'application/pdf',
    });
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [file],
    });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onUploadFiles).toHaveBeenCalledWith([file]);
  } finally {
    await view.unmount();
  }
});

it('renders the r22 selected-document chip with remove action and desktop caption', async () => {
  const onRemove = vi.fn();
  const view = await render(
    <ComposerDocumentChip
      name="Perjanjian Jual Beli Tanah.pdf"
      onRemove={onRemove}
    />,
  );
  const chip = view.container.querySelector('[data-composer-document]');
  expect(chip).toBeTruthy();
  expect(chip?.textContent).toContain('Perjanjian Jual Beli Tanah.pdf');
  expect(view.container.textContent).toContain(
    'The full document text is included with your message.',
  );
  const caption = [...view.container.querySelectorAll('span')].find(
    (el) =>
      el.textContent ===
      'The full document text is included with your message.',
  );
  expect(caption?.className).toContain('max-md:hidden');
  const remove = view.container.querySelector(
    '[aria-label="Remove document"]',
  )!;
  await act(async () => {
    remove.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await settle();
  expect(onRemove).toHaveBeenCalledTimes(1);
  await view.unmount();
});

it('forwards a picker-selected document on new-chat creation', async () => {
  const chatId = '11111111-1111-4111-8111-111111111111';
  const versionId = '99999999-9999-4999-8999-999999999999';
  documentOptionsSpy.mockResolvedValue([
    {
      documentId: '55555555-5555-4555-8555-555555555555',
      documentVersionId: versionId,
      title: 'Perjanjian Jual Beli Tanah.pdf',
      projectId: '66666666-6666-4666-8666-666666666666',
      containerLabel: 'PT Sinar Abadi',
    },
  ]);
  const client = {
    create: vi.fn().mockResolvedValue({
      chatId,
      userMessageId: '22222222-2222-4222-8222-222222222222',
      assistantMessageId: '33333333-3333-4333-8333-333333333333',
      runId: '44444444-4444-4444-8444-444444444444',
    }),
    get: vi.fn(),
    send: vi.fn(),
    edit: vi.fn(),
    regenerate: vi.fn(),
    setViewedLeaf: vi.fn(),
    setFeedback: vi.fn(),
    list: vi.fn(),
    search: vi.fn(),
    resolveSearchMatch: vi.fn(),
  };
  const push = vi.fn();
  const view = await render(
    wrapped(
      <ChatView
        client={client as never}
        actorScope="org:user"
        displayName="Ada"
        orgId="org-id"
        userId="user-id"
        onNavigate={push}
      />,
    ),
  );
  try {
    await settle();
    const attach = view.container.querySelector<HTMLButtonElement>(
      '[data-composer-attach]',
    )!;
    expect(attach).toBeTruthy();
    await act(async () => {
      attach.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settleUntil(() => documentOptionsSpy.mock.calls.length > 0);
    await settleUntil(() =>
      Boolean(
        view.container.querySelector(
          '[aria-label="Perjanjian Jual Beli Tanah.pdf — PT Sinar Abadi"]',
        ),
      ),
    );
    const option = view.container.querySelector(
      '[aria-label="Perjanjian Jual Beli Tanah.pdf — PT Sinar Abadi"]',
    )!;
    await act(async () => {
      option.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settle();
    expect(
      view.container.querySelector('[data-composer-document]')?.textContent,
    ).toContain('Perjanjian Jual Beli Tanah.pdf');

    const input = view.container.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )!.set!.call(input, 'List the payment obligations');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      view.container
        .querySelector('form')!
        .dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
    });
    await settleUntil(() => client.create.mock.calls.length > 0);
    expect(client.create).toHaveBeenCalledWith(
      expect.objectContaining({
        text: 'List the payment obligations',
        documentVersionIds: [versionId],
      }),
    );
    await settleUntil(() => push.mock.calls.length > 0);
    expect(push).toHaveBeenCalledWith(`/chats/${chatId}`);
  } finally {
    await view.unmount();
  }
});
