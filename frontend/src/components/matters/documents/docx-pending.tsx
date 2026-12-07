// F7.1 task 13 / prototype r20 — the Word preview panels. preparing: the
// document is already ready and malware-scanned, only the rendition is
// still converting; unavailable: conversion failed, the original is still
// downloadable and editors may retry. The legacy not-needed panel (a
// pre-enrichment upload the rendition pipeline never reaches) offers the
// download with the honest scan sentence. Copy verbatim from r20.
'use client';

import type { FC } from 'react';
import Link from 'next/link';
import { DownloadIcon, FileTextIcon, Loader2Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';

function download(downloadUrl: string) {
  window.open(downloadUrl, '_blank', 'noopener');
}

const BackToDocuments: FC<{ projectId: string }> = ({ projectId }) => (
  <Button
    type="button"
    variant="outline"
    nativeButton={false}
    render={<Link href={`/matters/${projectId}`} />}
  >
    Back to documents
  </Button>
);

export const PreviewPreparing: FC<{
  projectId: string;
  displayName: string;
  downloadUrl: string;
}> = ({ projectId, displayName, downloadUrl }) => (
  <div
    data-preview-preparing
    className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-14 text-center"
  >
    <Loader2Icon
      className="text-muted-foreground size-6 animate-spin"
      aria-hidden
    />
    <h2 className="text-[17px] font-semibold">{displayName}</h2>
    <p className="text-muted-foreground max-w-[440px] text-sm leading-[1.55]">
      Preparing the preview — the document is already ready and passed the
      malware scan. Download the original to read it now.
    </p>
    <div className="mt-2 flex items-center gap-2">
      <Button type="button" onClick={() => download(downloadUrl)}>
        <DownloadIcon className="size-4" aria-hidden />
        Download
      </Button>
      <BackToDocuments projectId={projectId} />
    </div>
  </div>
);

export const PreviewUnavailable: FC<{
  projectId: string;
  displayName: string;
  downloadUrl: string;
  onRetry?: () => void;
}> = ({ projectId, displayName, downloadUrl, onRetry }) => (
  <div
    data-preview-unavailable
    className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-14 text-center"
  >
    <FileTextIcon className="text-muted-foreground size-6" aria-hidden />
    <h2 className="text-[17px] font-semibold">{displayName}</h2>
    <p className="text-muted-foreground max-w-[440px] text-sm leading-[1.55]">
      The preview could not be prepared — the conversion service reported an
      error. The file itself is ready and passed the malware scan: download it
      to read it, or retry the preview.
    </p>
    <div className="mt-2 flex items-center gap-2">
      <Button type="button" onClick={() => download(downloadUrl)}>
        <DownloadIcon className="size-4" aria-hidden />
        Download
      </Button>
      {onRetry ? (
        <Button
          type="button"
          variant="outline"
          data-retry-preview
          onClick={onRetry}
        >
          Retry preview
        </Button>
      ) : null}
      <BackToDocuments projectId={projectId} />
    </div>
  </div>
);

/** Legacy pre-enrichment Word document: no rendition pipeline ever reaches
 * it, so the honest offer is the download with the scan sentence. */
export const DocxPending: FC<{
  projectId: string;
  displayName: string;
  downloadUrl: string;
}> = ({ projectId, displayName, downloadUrl }) => (
  <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-14 text-center">
    <FileTextIcon className="text-muted-foreground size-6" aria-hidden />
    <h2 className="text-[17px] font-semibold">{displayName}</h2>
    <p className="text-muted-foreground max-w-[440px] text-sm leading-[1.55]">
      Download the file to read it — it passed the malware scan.
    </p>
    <div className="mt-2 flex items-center gap-2">
      <Button type="button" onClick={() => download(downloadUrl)}>
        <DownloadIcon className="size-4" aria-hidden />
        Download
      </Button>
      <BackToDocuments projectId={projectId} />
    </div>
  </div>
);
