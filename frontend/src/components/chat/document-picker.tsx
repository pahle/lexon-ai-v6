'use client';

import type { FC } from 'react';
import type { ChatDocumentOption } from '@lexon/contracts';

/** C2 Track 0 seam (owner: Track D, #24/#25). Accessible searchable document
 * combobox; Track E's quick actions (#35) and the document-request dock use
 * it. Escape closes only the picker and returns focus to `returnFocusTo`. */
export interface DocumentPickerProps {
  readonly chatId?: string | undefined;
  readonly label: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSelect: (option: ChatDocumentOption) => void;
  readonly suggestedDocumentIds?: readonly string[] | undefined;
  readonly returnFocusTo?: HTMLElement | null | undefined;
}

export const DocumentPicker: FC<DocumentPickerProps> = () => null;
