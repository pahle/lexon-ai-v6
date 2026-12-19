'use client';

import { createContext, useContext } from 'react';
import type { CitationLocation } from '@lexon/contracts';

/** C2 Track 0 seam (owner: Track C, #15–#17). Citation pills, attachment
 * chips, artifact cards (A), and edit cards (B) open the panel through this
 * context; Track C provides the real implementation per chat column. */
export interface DocumentPanelTarget {
  readonly documentId: string;
  /** Null opens the current accessible version. */
  readonly versionId: string | null;
  readonly displayName?: string | undefined;
  readonly location?: CitationLocation | null | undefined;
  /** For the edit card: jump to these revision ids in the editor. */
  readonly revisionIds?: readonly string[] | undefined;
  readonly origin: 'citation' | 'attachment' | 'artifact' | 'edit';
  /** Focus returns here when the panel closes (Escape). */
  readonly returnFocusTo?: HTMLElement | null | undefined;
}

export interface DocumentPanelApi {
  open(target: DocumentPanelTarget): void;
  close(): void;
  readonly current: DocumentPanelTarget | null;
}

const noop: DocumentPanelApi = { open() {}, close() {}, current: null };

export const DocumentPanelContext = createContext<DocumentPanelApi>(noop);

export function useDocumentPanel(): DocumentPanelApi {
  return useContext(DocumentPanelContext);
}
