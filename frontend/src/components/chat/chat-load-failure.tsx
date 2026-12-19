'use client';

import type { FC } from 'react';

/** C2 Track 0 seam (owner: Track D, #38). Track C mounts it in chat-view when
 * the thread fails to load. */
export interface ChatLoadFailureProps {
  readonly onRetry: () => void;
  readonly backHref: string;
}

export const ChatLoadFailure: FC<ChatLoadFailureProps> = () => null;
