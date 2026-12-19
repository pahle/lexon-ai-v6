import type { ChatApi } from '@lexon/contracts';
import type { ShareAdapter, SharePerson } from '../share-adapter';

export function chatShareAdapter({
  client,
  chat,
  owner,
}: {
  client: ChatApi;
  chat: { id: string; title: string };
  owner: SharePerson | null;
}): ShareAdapter {
  return {
    resourceKey: chat.id,
    noun: 'chat',
    title: `Share “${chat.title}”`,
    explanation:
      'People you share with can read this chat. They can’t reply, edit or delete it.',
    roles: [],
    owner,
    async list() {
      return {
        grants: (await client.listShares(chat.id)).map((share) => ({
          userId: share.userId,
          name: share.name,
          email: share.email,
          role: 'read-only' as const,
        })),
      };
    },
    async add(userId) {
      await client.addShares(chat.id, { userIds: [userId] });
    },
    async remove(userId) {
      await client.removeShare(chat.id, userId);
    },
  };
}
