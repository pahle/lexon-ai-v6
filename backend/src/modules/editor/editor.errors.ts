export type EditorErrorCode =
  | 'editor_timeout'
  | 'editor_queue_full'
  | 'editor_worker_failed'
  | 'editor_operation_failed'
  | 'editor_anchor_not_found'
  | 'editor_anchor_ambiguous'
  | 'editor_stale'
  | 'editor_unsupported_export'
  | 'editor_fragment_context_missing'
  | 'editor_fragment_context_ambiguous'
  | 'editor_fragment_invalid'
  | 'editor_fragment_oversized';

export class EditorError extends Error {
  constructor(
    readonly code: EditorErrorCode,
    options?: ErrorOptions,
  ) {
    super(code, options);
    this.name = 'EditorError';
  }
}
