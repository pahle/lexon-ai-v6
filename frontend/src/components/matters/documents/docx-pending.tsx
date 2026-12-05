// F7 task 12 / prototype r19 — DOCX preview-unavailable panel: conversion
// arrives with a later slice; the download path is always available.
'use client';

import type { FC } from 'react';
import Link from 'next/link';
import { DownloadIcon, FileTextIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';

export const DocxPending: FC<{
  projectId: string;
  displayName: string;
  downloadUrl: string;
}> = ({ projectId, displayName, downloadUrl }) => (
  <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-14 text-center">
    <FileTextIcon className="text-muted-foreground size-6" aria-hidden />
    <h2 className="text-[17px] font-semibold">{displayName}</h2>
    <p className="text-muted-foreground max-w-[440px] text-sm leading-relaxed">
      DOCX preview arrives with conversion in a later release. Download the
      file to read it — it passed the malware scan.
    </p>
    <div className="mt-2 flex items-center gap-2">
      <Button
        type="button"
        onClick={() => window.open(downloadUrl, '_blank', 'noopener')}
      >
        <DownloadIcon className="size-4" aria-hidden />
        Download
      </Button>
      <Button
        type="button"
        variant="outline"
        nativeButton={false}
        render={<Link href={`/matters/${projectId}`} />}
      >
        Back to documents
      </Button>
    </div>
  </div>
);
