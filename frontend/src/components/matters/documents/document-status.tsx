// F7 task 11 / prototype r19 — the status cell of the documents table.
// Processing rows carry a spinner with the pipeline stage; failed rows
// name the reason; blocked rows show the shield with "Malware detected".
import type { FC } from 'react';
import { Loader2Icon, ShieldAlertIcon } from 'lucide-react';
import type {
  DocumentReasonCode,
  DocumentStage,
  DocumentVersionStatus,
} from '@lexon/contracts';

const STAGE_LABEL: Record<DocumentStage, string> = {
  scan: 'Scanning',
  validate: 'Validating',
  extract: 'Extracting',
  chunk: 'Preparing',
};

const PROCESSING_LABEL: Partial<Record<DocumentVersionStatus, string>> = {
  uploaded: 'Queued',
  scanning: 'Scanning',
  validating: 'Validating',
  extracting: 'Extracting',
  chunking: 'Preparing',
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
  invalid_pdf: 'Not a valid PDF',
  invalid_docx: 'Not a valid DOCX',
  password_protected: 'Password-protected files are not supported',
};

export const DocumentStatus: FC<{
  status: DocumentVersionStatus;
  stage: DocumentStage | null;
  reasonCode: DocumentReasonCode | null;
}> = ({ status, stage, reasonCode }) => {
  if (status === 'ready') return <span className="text-foreground">Ready</span>;
  if (status === 'blocked')
    return (
      <span className="text-destructive inline-flex items-center gap-1.5">
        <ShieldAlertIcon className="size-3.5" aria-hidden />
        Malware detected
      </span>
    );
  if (status === 'failed')
    return (
      <span className="text-destructive">
        Failed —{' '}
        {(reasonCode && REASON_LABEL[reasonCode]) ?? 'processing error'}
      </span>
    );
  const label =
    (stage && STAGE_LABEL[stage]) ?? PROCESSING_LABEL[status] ?? 'Processing';
  return (
    <span
      data-status="processing"
      className="text-muted-foreground inline-flex items-center gap-1.5"
    >
      <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
      {label}
    </span>
  );
};
