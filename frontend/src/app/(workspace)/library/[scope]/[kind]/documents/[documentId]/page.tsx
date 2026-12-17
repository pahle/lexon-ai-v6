import { notFound } from 'next/navigation';
import type { LibraryKind, LibraryScope } from '@lexon/contracts';
import { LibraryEditorClient } from './library-editor-client';

export default async function LibraryDocumentRoute({
  params,
  searchParams,
}: {
  params: Promise<{ scope: string; kind: string; documentId: string }>;
  searchParams: Promise<{ focusEdit?: string | string[] }>;
}) {
  const { scope, kind, documentId } = await params;
  if (
    (scope !== 'personal' && scope !== 'firm') ||
    (kind !== 'files' && kind !== 'templates')
  )
    notFound();
  const query = await searchParams;
  const focusEdit = Array.isArray(query.focusEdit)
    ? query.focusEdit[0]
    : query.focusEdit;
  return (
    <LibraryEditorClient
      libraryScope={scope as LibraryScope}
      kind={kind as LibraryKind}
      documentId={documentId}
      {...(focusEdit ? { focusEditId: focusEdit } : {})}
    />
  );
}
