'use client';

import type { FC } from 'react';
import type { ChatRunMetadata } from '@lexon/contracts';

/** C2 Track 0 seam (owner: Track D, #26–#28). Track C mounts it in the
 * assistant message footer to show the actual model and effort used. */
export interface MessageRunMetaProps {
  readonly run?: ChatRunMetadata | undefined;
}

export const MessageRunMeta: FC<MessageRunMetaProps> = () => null;
