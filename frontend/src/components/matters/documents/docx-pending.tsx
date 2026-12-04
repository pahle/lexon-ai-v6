// F7 task 12 / prototype r19 — DOCX preview-unavailable panel: conversion
// arrives with a later slice; the download path is always available.
'use client';

import type { FC } from 'react';
import { DownloadIcon, FileTextIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';

export const DocxPending: FC<{
  displayName: string;
  downloadUrl: string;
}> = ({ displayName, downloadUrl }) => (
  <div className="border-border bg-background flex flex-col items-center gap-3 rounded-[12px] border px-6 py-14 text-center">
    <FileTextIcon className="text-muted-foreground size-8" aria-hidden />
    <p className="text-sm font-medium">Preview arrives with conversion</p>
    <p className="text-muted-foreground max-w-md text-sm">
      “{displayName}” is a DOCX document. Inline preview arrives when the
      conversion pipeline lands; download the file to read it now.
    </p>
    <Button
      type="button"
      variant="outline"
      onClick={() => window.open(downloadUrl, '_blank', 'noopener')}
    >
      <DownloadIcon className="size-4" aria-hidden />
      Download
    </Button>
  </div>
);
