'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { TabularApi } from '../../lib/tabular-api';
import { Button } from '../ui/button';

export function TabularNewReviewPage({ client }: { client: TabularApi }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="mx-auto flex w-full max-w-lg flex-col gap-4 px-4 py-10">
      <div>
        <h1 className="text-xl font-medium">New tabular review</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Compare indexed documents side by side across citation-backed
          extraction columns. You will add documents and columns next.
        </p>
      </div>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim() === '') return;
          setCreating(true);
          setError(null);
          void client
            .create({ name: name.trim(), matterId: null })
            .then((created) => {
              router.push(`/reviews/${created.id}`);
            })
            .catch((cause: unknown) => {
              setError(
                cause instanceof Error
                  ? cause.message
                  : 'The review could not be created.',
              );
              setCreating(false);
            });
        }}
      >
        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium" htmlFor="review-name">
            Review name
          </label>
          <input
            id="review-name"
            aria-label="Review name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Vendor agreement risk matrix"
            autoFocus
            className="border-input bg-background focus-visible:ring-ring/50 rounded-md border px-3 py-2 text-sm outline-none focus-visible:ring-2"
          />
        </div>
        {error ? (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : null}
        <div className="flex items-center gap-2">
          <Button type="submit" disabled={creating || name.trim() === ''}>
            {creating ? 'Creating…' : 'Create review'}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => router.push('/reviews')}
            disabled={creating}
          >
            Cancel
          </Button>
        </div>
      </form>
    </div>
  );
}
