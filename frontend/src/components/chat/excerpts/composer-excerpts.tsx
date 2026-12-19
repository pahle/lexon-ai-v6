'use client';

import { createContext, useContext, type FC } from 'react';
import type {
  ChatExcerpt,
  ChatExcerptInput,
  ChatMessageAttachment,
} from '@lexon/contracts';

/** C2 Track 0 seams (owner: Track D, #19/#20/#22). Track C mounts these in
 * the message and workspace regions; Track D implements them. */

/** An excerpt staged in a composer before send. */
export interface ComposerExcerptDraft extends ChatExcerptInput {
  /** Client-only key for the chip list. */
  readonly key: string;
  readonly sourceLabel: string;
  readonly sourceRole: 'user' | 'assistant';
}

/** Implemented by each column's composer; never replaces the typed draft. */
export interface ComposerExcerptTarget {
  addExcerpt(excerpt: ComposerExcerptDraft): void;
  focus(): void;
}

export const ComposerExcerptTargetContext =
  createContext<ComposerExcerptTarget | null>(null);

export function useComposerExcerptTarget(): ComposerExcerptTarget | null {
  return useContext(ComposerExcerptTargetContext);
}

/** Extra destinations offered next to "Quote" (e.g. "Ask in other chat"). */
export interface QuoteTarget {
  readonly label: string;
  onSelect(excerpt: ComposerExcerptDraft): void;
}

export interface MessageQuoteToolbarProps {
  readonly chatId: string;
  readonly messageId: string;
  readonly role: 'user' | 'assistant';
  /** The rendered message element whose text selection is observed. */
  readonly container: HTMLElement | null;
  readonly extraTargets?: readonly QuoteTarget[] | undefined;
}

export const MessageQuoteToolbar: FC<MessageQuoteToolbarProps> = () => null;

export interface UserMessageContextProps {
  readonly excerpts?: readonly ChatExcerpt[] | undefined;
  readonly attachments?: readonly ChatMessageAttachment[] | undefined;
}

/** Renders a user turn's quotes (distinct from the note) and attachments. */
export const UserMessageContext: FC<UserMessageContextProps> = () => null;
