import { notFound } from 'next/navigation';
import type { LibraryKind, LibraryScope } from '@lexon/contracts';
import { LibraryCollectionClient } from './library-collection-client';

export default async function LibraryCollectionRoute({
  params,
}: {
  params: Promise<{ scope: string; kind: string }>;
}) {
  const { scope, kind } = await params;
  if (
    (scope !== 'personal' && scope !== 'firm') ||
    (kind !== 'files' && kind !== 'templates')
  )
    notFound();
  return (
    <LibraryCollectionClient
      libraryScope={scope as LibraryScope}
      kind={kind as LibraryKind}
    />
  );
}
