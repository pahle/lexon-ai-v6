export type EditorErrorCode =
  | 'editor_timeout'
  | 'editor_queue_full'
  | 'editor_worker_failed'
  | 'editor_operation_failed'
  | 'editor_anchor_not_found'
  | 'editor_anchor_ambiguous'
  | 'editor_stale'
  | 'editor_unsupported_export';

export class EditorError extends Error {
  constructor(
    readonly code: EditorErrorCode,
    options?: ErrorOptions,
  ) {
    super(code, options);
    this.name = 'EditorError';
  }
}
