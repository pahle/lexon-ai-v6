'use client';

import { useEffect, useMemo, useState } from 'react';
import { XIcon } from 'lucide-react';
import type { TabularReviewChat } from '@lexon/contracts';
import type { TabularApi } from '@/lib/tabular-api';
import { createChatClient } from '@/lib/chat-client';
import { ChatView } from '@/components/chat/chat-view';
import { useWorkspace } from '@/components/shell/workspace-provider';
import { Button } from '../ui/button';
import { Spinner } from '../ui/spinner';

export function TabularChatPanel({
  client,
  reviewId,
  onClose,
}: {
  client: TabularApi;
  reviewId: string;
  onClose: () => void;
}) {
  const { identity } = useWorkspace();
  const chatClient = useMemo(() => createChatClient({ baseUrl: '/api' }), []);
  const [binding, setBinding] = useState<TabularReviewChat | null>(null);
  const [chatId, setChatId] = useState<string | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let mounted = true;
    void client
      .reviewChat(reviewId)
      .then((result) => {
        if (!mounted) return;
        setBinding(result);
        if (result.chatId !== null) setChatId(result.chatId);
      })
      .catch(() => {
        if (mounted) setError(true);
      });
    return () => {
      mounted = false;
    };
  }, [client, reviewId]);
  const actorScope = identity
    ? `${identity.organization.id}:${identity.user.id}`
    : '';
  return (
    <aside
      aria-label="Review chat"
      className="border-border bg-background flex h-full w-[min(430px,42vw)] min-w-[340px] flex-col border-l max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:z-30 max-md:w-[min(430px,calc(100%-24px))] max-md:shadow-xl"
    >
      <div className="border-border flex items-start justify-between gap-3 border-b px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-medium">Review chat</h2>
          <p className="text-muted-foreground mt-0.5 text-xs">
            Grounded in extracted cells and source documents
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Close review chat"
          onClick={onClose}
        >
          <XIcon aria-hidden="true" />
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-destructive p-4 text-sm">
          Review chat could not be opened.
        </p>
      ) : !identity || binding === null ? (
        <div className="text-muted-foreground flex flex-1 items-center justify-center gap-2 text-sm">
          <Spinner className="size-3.5" aria-hidden="true" />
          <span className="sr-only">Opening review chat…</span>
        </div>
      ) : binding.chatId !== null && binding.access === 'reader' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <p className="text-muted-foreground border-border border-b px-4 py-2 text-xs">
            Read-only: only the chat owner can continue this thread.
          </p>
          <ChatView
            chatId={chatId ?? binding.chatId}
            actorScope={actorScope}
            displayName={identity.user.name}
            client={chatClient}
            orgId={identity.organization.id}
            userId={identity.user.id}
            onNavigate={() => undefined}
          />
        </div>
      ) : (
        <ChatView
          {...(chatId === null ? {} : { chatId })}
          actorScope={actorScope}
          displayName={identity.user.name}
          client={chatClient}
          orgId={identity.organization.id}
          userId={identity.user.id}
          bootTabularReviewId={reviewId}
          onNavigate={(path) => {
            const created = /\/chats\/([0-9a-f-]{36})/i.exec(path)?.[1];
            if (created) setChatId(created);
          }}
        />
      )}
    </aside>
  );
}
