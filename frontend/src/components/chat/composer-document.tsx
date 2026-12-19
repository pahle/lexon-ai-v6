'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { FileTextIcon, PaperclipIcon, XIcon } from 'lucide-react';
import type { ChatDocumentOption } from '@lexon/contracts';
import { createChatClient } from '@/lib/chat-client';
import { ComposerUploadButton } from '@/components/chat/composer-upload';
import { cn } from '@/lib/utils';

export interface ComposerDocumentSelection {
  readonly versionId: string;
  readonly name: string;
  readonly containerLabel?: string;
}

/** r22 composer document-selection chip: compact neutral pill, document glyph,
 * one removable selection, and a desktop-only explanation that the full text
 * is included with the next message. */
export function ComposerDocumentChip({
  name,
  onRemove,
}: {
  readonly name: string;
  readonly onRemove: () => void;
}) {
  return (
    <div
      data-composer-document-state="selected"
      className="flex min-w-0 items-center gap-2.5 self-start"
    >
      <span
        data-composer-document
        className="bg-muted border-border flex h-[30px] min-w-0 items-center gap-1.5 rounded-[9px] border py-0 pr-1 pl-2 text-[13px] font-medium"
      >
        <FileTextIcon
          aria-hidden="true"
          className="text-muted-foreground size-3.5 shrink-0"
        />
        <span className="min-w-0 truncate">{name}</span>
        <button
          type="button"
          aria-label="Remove document"
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
          className="text-muted-foreground hover:text-foreground focus-visible:outline-ring -mr-0.5 inline-flex size-5 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-1"
        >
          <XIcon aria-hidden="true" className="size-3.5" />
        </button>
      </span>
      <span className="text-muted-foreground min-w-0 truncate text-xs max-md:hidden">
        The full document text is included with your message.
      </span>
    </div>
  );
}

function optionLabel(option: ChatDocumentOption) {
  return `${option.title} — ${option.containerLabel}`;
}

/** The paperclip picker is intentionally backed by the unified chat document
 * options endpoint, not by the matter list: new and existing chats then share
 * one selection mechanism across every document the caller can already see. */
export function ComposerDocumentPicker({
  selectedDocument,
  onChange,
  disabled = false,
  onUploadFiles,
  uploadDisabledReason,
}: {
  readonly selectedDocument?: ComposerDocumentSelection | null | undefined;
  readonly onChange: (document: ComposerDocumentSelection | null) => void;
  readonly disabled?: boolean;
  readonly onUploadFiles?: (files: readonly File[]) => void;
  readonly uploadDisabledReason?: string;
}) {
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<readonly ChatDocumentOption[] | null>(
    null,
  );
  const [failed, setFailed] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const client = useMemo(() => createChatClient({ baseUrl: '/api' }), []);

  useEffect(() => {
    if (!open || options !== null) return;
    let cancelled = false;
    const controller = new AbortController();
    void client
      .documentOptions(controller.signal)
      .then((result) => {
        if (!cancelled) setOptions(result);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [client, open, options]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative flex min-w-0 items-center">
      <button
        type="button"
        data-composer-attach
        aria-label="Attach a document"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          'text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:outline-ring inline-flex size-8 items-center justify-center rounded-full focus-visible:outline-2 disabled:opacity-40',
          selectedDocument && 'text-foreground',
        )}
      >
        <PaperclipIcon aria-hidden="true" className="size-[15px]" />
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label="Choose a document"
          className="bg-popover border-border absolute bottom-9 left-0 z-40 max-h-64 w-80 max-w-[calc(100vw-32px)] overflow-auto rounded-xl border p-1 shadow-lg"
        >
          <ComposerUploadButton
            variant="menu"
            disabled={disabled || uploadDisabledReason !== undefined}
            {...(uploadDisabledReason
              ? { disabledReason: uploadDisabledReason }
              : {})}
            onFiles={(files) => {
              onUploadFiles?.(files);
              setOpen(false);
            }}
          />
          {failed ? (
            <p className="text-muted-foreground px-2.5 py-2 text-sm">
              Documents could not be loaded.
            </p>
          ) : options === null ? (
            <p className="text-muted-foreground px-2.5 py-2 text-sm">
              Searching documents…
            </p>
          ) : options.length === 0 ? (
            <p className="text-muted-foreground px-2.5 py-2 text-sm">
              No searchable documents are available yet.
            </p>
          ) : (
            options.map((option) => (
              <button
                key={option.documentVersionId}
                type="button"
                aria-label={optionLabel(option)}
                onClick={() => {
                  onChange({
                    versionId: option.documentVersionId,
                    name: option.title,
                    containerLabel: option.containerLabel,
                  });
                  setOpen(false);
                }}
                className="hover:bg-accent focus-visible:outline-ring flex w-full flex-col rounded-lg px-2.5 py-2 text-left focus-visible:outline-2"
              >
                <span className="min-w-0 truncate text-sm font-medium">
                  {option.title}
                </span>
                <span className="text-muted-foreground min-w-0 truncate text-xs">
                  {option.containerLabel}
                </span>
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
