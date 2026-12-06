// F7 task 11 / prototype r19 — the status cell of the documents table.
// Ready rows are green with the check, carrying a second line when pages
// have no text; processing rows spin with the pipeline stage label;
// failed rows name the reason with an inline Retry; blocked rows show the
// shield with "Malware detected". Structure per r19 `.docst`/`.docsub`.
import type { FC } from 'react';
import {
  CheckIcon,
  CircleAlertIcon,
  Loader2Icon,
  ShieldAlertIcon,
} from 'lucide-react';
import type {
  DocumentReasonCode,
  DocumentStage,
  DocumentVersionStatus,
} from '@lexon/contracts';

const STAGE_LABEL: Record<DocumentStage, string> = {
  scan: 'Scanning for malware',
  validate: 'Validating',
  convert: 'Converting',
  extract: 'Extracting text',
  chunk: 'Indexing',
};

const PROCESSING_LABEL: Partial<Record<DocumentVersionStatus, string>> = {
  uploaded: 'Queued',
  scanning: 'Scanning for malware',
  validating: 'Validating',
  converting: 'Converting',
  extracting: 'Extracting text',
  chunking: 'Indexing',
};

const REASON_LABEL: Partial<Record<DocumentReasonCode, string>> = {
  unsupported_type: 'Unsupported file type',
  file_too_large: 'File too large',
  batch_too_large: 'Batch too large',
  too_many_files: 'Too many files',
  size_mismatch: 'Size mismatch',
  magic_mismatch: 'File content does not match its type',
  checksum_mismatch: 'Checksum mismatch',
  scan_unavailable: 'Malware scan unavailable',
  malware_detected: 'Malware detected',
  invalid_pdf: 'Invalid PDF',
  invalid_docx: 'Not a valid DOCX',
  image_decode_failed: 'Image could not be decoded',
  conversion_failed: 'Conversion failed',
  password_protected: 'Password-protected files are not supported',
};

const cell =
  'inline-flex flex-wrap items-center gap-1.5 text-[13px] leading-[1.3]';
const sub = 'text-muted-foreground basis-full text-xs';

export const DocumentStatus: FC<{
  status: DocumentVersionStatus;
  stage: DocumentStage | null;
  reasonCode: DocumentReasonCode | null;
  /** Ready-with-caveat note, e.g. "No text on 3 pages" (r19 `.docsub`). */
  note?: string;
  /** Failed rows offer an inline Retry to members who may mutate. */
  onRetry?: () => void;
}> = ({ status, stage, reasonCode, note, onRetry }) => {
  if (status === 'ready')
    return (
      <span className={`${cell} text-green-700 dark:text-green-500`}>
        <CheckIcon className="size-3.5" aria-hidden />
        Ready
        {note !== undefined && <span className={sub}>{note}</span>}
      </span>
    );
  if (status === 'blocked')
    return (
      <span className={`${cell} text-destructive`}>
        <ShieldAlertIcon className="size-3.5" aria-hidden />
        Blocked
        <span className={sub}>Malware detected</span>
      </span>
    );
  if (status === 'failed')
    return (
      <span className={`${cell} text-destructive`}>
        <CircleAlertIcon className="size-3.5" aria-hidden />
        Failed
        <span className={sub}>
          {(reasonCode && REASON_LABEL[reasonCode]) ?? 'processing error'}
          {onRetry !== undefined && (
            <>
              {' · '}
              <button
                type="button"
                className="text-foreground underline underline-offset-2"
                onClick={(event) => {
                  event.stopPropagation();
                  onRetry();
                }}
              >
                Retry
              </button>
            </>
          )}
        </span>
      </span>
    );
  const label =
    (stage && STAGE_LABEL[stage]) ?? PROCESSING_LABEL[status] ?? 'Processing';
  return (
    <span data-status="processing" className={`${cell} text-muted-foreground`}>
      <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
      {label}
    </span>
  );
};
