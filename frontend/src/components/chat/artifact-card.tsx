'use client';

import type { FC } from 'react';
import type { ChatArtifactData } from '@lexon/contracts';
import type { DocumentPanelTarget } from './document-panel/document-panel-context';

/** C2 Track 0 seam (owner: Track A, #4/#5). Final props; Track A replaces the
 * body with the artifact card. Track C mounts it for `data-artifact` parts. */
export interface ArtifactCardProps {
  readonly artifact: ChatArtifactData;
  /** Opens the document side panel of the current chat column (#16). */
  readonly onOpen: (target: DocumentPanelTarget) => void;
  /** Regenerates the answer for a retryable failure (#5). */
  readonly onRetry?: (() => void) | undefined;
}

export const ArtifactCard: FC<ArtifactCardProps> = ({ artifact }) => (
  <p data-artifact-card className="text-muted-foreground text-sm">
    {artifact.displayName}
  </p>
);
