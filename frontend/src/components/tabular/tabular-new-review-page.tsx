'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { TabularApi } from '../../lib/tabular-api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '../ui/field';

export function TabularNewReviewPage({ client }: { client: TabularApi }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const trimmed = name.trim();
    if (trimmed === '') {
      setValidationError('Enter a review name before creating the review.');
      return;
    }
    setValidationError(null);
    setCreating(true);
    setError(null);
    void client
      .create({ name: trimmed, matterId: null })
      .then((created) => {
        router.push(`/reviews/${created.id}`);
      })
      .catch(() => {
        setError('We could not create the review. Try again.');
        setCreating(false);
      });
  };

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-10">
      <div>
        <Button
          type="button"
          variant="link"
          className="mb-3 h-auto px-0 text-sm"
          onClick={() => router.push('/reviews')}
        >
          Back to tabular reviews
        </Button>
        <h1 className="font-serif text-[32px] leading-[1.15] font-normal tracking-[-0.005em]">
          New tabular review
        </h1>
        <p className="text-muted-foreground mt-2 max-w-lg text-sm leading-6">
          Compare indexed documents side by side across citation-backed
          extraction columns. You will add documents and columns next. The
          review is saved as a standalone review in this workspace.
        </p>
      </div>
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="review-name">Review name</FieldLabel>
            <Input
              id="review-name"
              aria-label="Review name"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (validationError) setValidationError(null);
              }}
              placeholder="Vendor agreement risk matrix"
              autoFocus
              aria-invalid={validationError ? true : undefined}
              aria-describedby="review-name-description review-name-error"
            />
            <FieldDescription id="review-name-description">
              Use a name your team will recognize in the reviews list.
            </FieldDescription>
            {validationError ? (
              <FieldError id="review-name-error">{validationError}</FieldError>
            ) : null}
          </Field>
        </FieldGroup>
        {error ? (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : null}
        <div className="flex items-center gap-2">
          <Button type="submit" disabled={creating}>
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
