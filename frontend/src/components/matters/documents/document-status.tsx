// F7 task 11 / prototype r19 — the status cell of the documents table.
// Ready rows are green with the check, carrying a second line when pages
// have no text; processing rows spin with the pipeline stage label;
// failed rows name the reason with an inline Retry; blocked rows show the
// shield with "Malware detected". Structure per r19 `.docst`/`.docsub`.
import type { FC, ReactNode } from 'react';
import {
  CheckIcon,
  CircleAlertIcon,
  ClockIcon,
  Loader2Icon,
  ShieldAlertIcon,
} from 'lucide-react';
import type {
  DocumentReasonCode,
  DocumentStage,
  DocumentVersionStatus,
  DocumentVersionSummary,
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

// ---------------------------------------------------------------------------
// F7.1 task 13 / prototype r20 — enrichment-state rows. For a ready version
// the status cell is decided by OCR/preview state first (the ocrRow/ocrStatus
// drawing): running shows page progress, waiting/queued shows the capacity
// copy, done with low-confidence pages names them, done_partial reads
// done-of-total, failed carries an editor Retry, and a failed Word rendition
// surfaces Preview unavailable. Everything else falls back to the pipeline
// DocumentStatus. Copy is verbatim from the r20 prototype.

// The shell reuses the r19 `cell`/`sub` classes: they are exactly r20's
// `.docst` (inline-flex, flex-wrap) and `.docsub` (flex-basis 100%), so the
// sub copy drops below the label and the compact copy reads fully inside the
// fixed 180px desktop status column. A nowrap shell rides the sub on the
// label's line and the column clips it (reviewer STOP (e) must-fix).
function rowShell(
  marker: string,
  processing: boolean,
  icon: ReactNode,
  label: string,
  subcopy: ReactNode,
) {
  return (
    <span {...{ [marker]: '' }} className={cell}>
      {icon}
      <span className={processing ? 'text-muted-foreground' : ''}>{label}</span>
      <span className={sub}>{subcopy}</span>
    </span>
  );
}

/** The ready-row enrichment status per r20, or null when the pipeline
 * DocumentStatus should render instead. Precedence: OCR states first —
 * searchability and citation safety outrank the preview surface. A plain
 * function rather than a component: the null return IS the fallback signal,
 * and a JSX element would never be null. */
export function enrichmentStatus({
  version,
  canMutate,
  onRetryOcr,
  onRetryPreview,
}: {
  version: DocumentVersionSummary;
  canMutate: boolean;
  onRetryOcr?: () => void;
  onRetryPreview?: () => void;
}): ReactNode {
  if (version.status !== 'ready') return null;
  const total = version.ocrPagesTotal ?? 0;
  if (version.ocrState === 'running')
    return rowShell(
      'data-ocr-running',
      true,
      <Loader2Icon className="size-3.5 animate-spin" aria-hidden />,
      'Reading scanned pages',
      `${version.ocrPagesDone ?? 0} of ${total} pages`,
    );
  if (version.ocrState === 'waiting_capacity' || version.ocrState === 'queued')
    return rowShell(
      'data-ocr-waiting',
      true,
      <ClockIcon className="size-3.5" aria-hidden />,
      'Waiting for OCR capacity',
      `${total} page${total === 1 ? '' : 's'} queued`,
    );
  if (version.ocrState === 'failed')
    return rowShell(
      'data-ocr-failed',
      false,
      <CheckIcon className="size-3.5" aria-hidden />,
      'Ready',
      <>
        OCR failed
        {canMutate && onRetryOcr ? (
          <>
            {' · '}
            <button
              type="button"
              className="text-foreground underline underline-offset-2"
              onClick={(event) => {
                event.stopPropagation();
                onRetryOcr();
              }}
            >
              Retry OCR
            </button>
          </>
        ) : null}
      </>,
    );
  if (version.ocrState === 'done_partial') {
    const read = version.ocrPagesDone ?? 0;
    const grand = total + (version.ocrPageLimitTotal ?? 0);
    return rowShell(
      'data-ocr-partial',
      false,
      <CheckIcon className="size-3.5" aria-hidden />,
      'Ready',
      `${read} of ${grand} pages read`,
    );
  }
  if (version.ocrState === 'done' && version.ocrLowConfidencePages.length > 0) {
    const pages = version.ocrLowConfidencePages;
    return rowShell(
      'data-ocr-lowconf',
      false,
      <CheckIcon className="size-3.5" aria-hidden />,
      'Ready',
      pages.length === 1
        ? `Low confidence: page ${pages[0]}`
        : `Low confidence: pages ${pages.join(', ')}`,
    );
  }
  if (version.previewState === 'unavailable')
    return rowShell(
      'data-preview-unavailable',
      false,
      <CheckIcon className="size-3.5" aria-hidden />,
      'Ready',
      <>
        Preview unavailable
        {canMutate && onRetryPreview ? (
          <>
            {' · '}
            <button
              type="button"
              className="text-foreground underline underline-offset-2"
              onClick={(event) => {
                event.stopPropagation();
                onRetryPreview();
              }}
            >
              Retry preview
            </button>
          </>
        ) : null}
      </>,
    );
  return null;
}
