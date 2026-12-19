'use client';

import { useContext, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { FileQuestionIcon } from 'lucide-react';
import type { LibraryKind, LibraryScope } from '@lexon/contracts';
import { useWorkspace } from '@/components/shell/workspace-provider';
import { ShellHeaderContext } from '@/components/shell/shell-header-context';
import { PageTitle } from '@/components/ui/page-title';
import { LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { DocxEditorShell } from '@/modules/docx-editor/editor-shell';
import { createEditorApi } from '@/modules/docx-editor/create-editor-api';

const docxMedia =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function kindLabel(kind: LibraryKind) {
  return kind === 'files' ? 'Files' : 'Templates';
}

/** Library DOCX editor route. The matter viewer's document-detail endpoint is
 * project-shaped, so this page uses the editor-open contract itself for the
 * bounded display metadata it needs; byte delivery stays on the authenticated
 * editor content route and never on the export lane. */
export function LibraryEditorClient({
  libraryScope,
  kind,
  documentId,
  focusEditId,
}: {
  readonly libraryScope: LibraryScope;
  readonly kind: LibraryKind;
  readonly documentId: string;
  readonly focusEditId?: string;
}) {
  const { identity } = useWorkspace();
  const setHeader = useContext(ShellHeaderContext);
  const client = useMemo(
    () =>
      createEditorApi({
        basePath: `/api/library/${encodeURIComponent(libraryScope)}/${encodeURIComponent(kind)}/documents/${encodeURIComponent(documentId)}/editor`,
      }),
    [libraryScope, kind, documentId],
  );
  const open = useQuery({
    queryKey: ['library-editor', libraryScope, kind, documentId, 'open'],
    queryFn: () => client.openEditor(),
    retry: false,
  });
  const document = open.data;
  const collectionHref = `/library/${libraryScope}/${kind}`;

  useEffect(() => {
    if (!document) return;
    setHeader(
      <>
        <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />
        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-sm">
          <Link
            href={collectionHref}
            className="border-border text-foreground hover:bg-accent inline-flex max-w-[130px] flex-none items-center gap-1.5 truncate rounded-full border px-2.5 py-[3px] text-[13px] no-underline md:max-w-[300px]"
          >
            <span className="truncate">
              {libraryScope === 'firm' ? 'Firm library' : 'Library'} ·{' '}
              {kindLabel(kind)}
            </span>
          </Link>
          <span aria-hidden="true" className="text-muted-foreground flex-none">
            ›
          </span>
          <PageTitle variant="page" className="flex-1 truncate">
            {document.documentName}
          </PageTitle>
        </div>
      </>,
    );
    return () => setHeader(null);
  }, [document, collectionHref, libraryScope, kind, setHeader]);

  if (!identity) return <LoadingState label="Verifying your workspace…" />;
  if (open.isError)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-16 text-center">
        <span className="bg-muted text-muted-foreground flex size-14 items-center justify-center rounded-[14px]">
          <FileQuestionIcon className="size-6" aria-hidden />
        </span>
        <h1 className="font-serif text-[32px] font-normal">
          Document not found
        </h1>
        <p className="text-muted-foreground max-w-md text-[15px] leading-[1.55]">
          This library document was deleted, or you do not have access to it.
        </p>
        <Button
          size="lg"
          className="mt-3"
          nativeButton={false}
          render={<Link href={collectionHref} />}
        >
          Back to the library
        </Button>
      </div>
    );
  if (!document) return <LoadingState label="Preparing the document…" />;
  if (document.mediaType !== docxMedia)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-16 text-center">
        <h1 className="font-serif text-[32px] font-normal">
          DOCX editor unavailable
        </h1>
        <p className="text-muted-foreground max-w-md text-[15px] leading-[1.55]">
          The canonical editor opens only DOCX documents.
        </p>
        <Button
          size="lg"
          className="mt-3"
          nativeButton={false}
          render={<Link href={collectionHref} />}
        >
          Back to the library
        </Button>
      </div>
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <DocxEditorShell
        key={document.currentVersionId}
        client={client}
        author={identity.user.name}
        userId={identity.user.id}
        initialVersionNumber={document.currentVersionNumber}
        {...(focusEditId ? { focusEditId } : {})}
        onVersionSaved={() => void open.refetch()}
        onReloadLatest={() => void open.refetch()}
      />
    </div>
  );
}
