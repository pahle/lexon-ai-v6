import type {
  DocumentEditCard,
  DocumentEditDecisionInput,
  DocumentEditDecisionResult,
} from '@lexon/contracts';

export type DocxEditorMode = 'view' | 'edit' | 'suggesting';

export interface EditorLockWire {
  readonly leaseToken: string;
  readonly holderUserId: string;
  readonly acquiredAt: string;
  readonly heartbeatAt: string;
  readonly expiresAt: string;
}

export interface EditorOpenWire {
  readonly documentId: string;
  readonly documentName: string;
  readonly currentVersionId: string;
  readonly currentVersionNumber: number;
  readonly mediaType: string;
  readonly access: 'owner' | 'editor' | 'viewer';
  readonly lock: Omit<EditorLockWire, 'leaseToken'> | null;
  readonly draft: {
    readonly documentId: string;
    readonly baseVersionId: string;
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly updatedAt: string;
  } | null;
}

export interface EditorVersionSaveWire {
  readonly versionId: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly createdAt: string;
}

export interface EditorLockApi {
  acquireLock(): Promise<EditorLockWire>;
  heartbeatLock(leaseToken: string): Promise<EditorLockWire>;
  releaseLock(leaseToken: string): Promise<unknown>;
}

export interface EditorApi extends EditorLockApi {
  forceReleaseLock(): Promise<unknown>;
  openEditor(): Promise<EditorOpenWire>;
  downloadDraftBytes(): Promise<Uint8Array>;
  fetchBytes(url: string): Promise<Uint8Array>;
  contentUrl(versionNumber: number): string;
  saveDraft(input: {
    readonly baseVersionId: string;
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly bytes: Uint8Array;
  }): Promise<unknown>;
  saveVersion(input: {
    readonly baseVersionId: string;
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly bytes: Uint8Array;
    readonly conflictBranch?: boolean;
    readonly branchLabel?: string;
  }): Promise<EditorVersionSaveWire>;
  exportUrl(format: 'docx' | 'pdf'): string;
  listEdits(): Promise<{ readonly edits: readonly DocumentEditCard[] }>;
  decideEdit(
    editId: string,
    input: DocumentEditDecisionInput,
  ): Promise<DocumentEditDecisionResult>;
}

export interface EditorAnchorTarget {
  readonly paraId: string;
}

export interface EditorHost {
  save(): Promise<Uint8Array>;
  load(bytes: Uint8Array): void;
  setRevisionDisplayMode?(mode: ReviewDisplayMode): void;
  scrollToAnchor(
    anchor: EditorAnchorTarget,
    options?: {
      readonly block?: 'start' | 'center' | 'centerIfNeeded' | 'nearest';
    },
  ): boolean;
  highlightAnchor?(
    anchor: EditorAnchorTarget,
    options?: { readonly timeoutMs?: number },
  ): boolean;
}

export type ReviewDisplayMode =
  'all-markup' | 'simple-markup' | 'proposed' | 'original';

export interface Scheduler {
  setTimeout(callback: () => void, delayMs: number): number;
  clearTimeout(id: number): void;
}
