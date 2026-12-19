'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from 'react';
import { PlusIcon } from 'lucide-react';
import type { MattersApi } from '@/lib/matters-api';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { isTenantScopeCurrent } from '@/lib/tenant-queries';
import { ChatClientError } from '@/lib/chat-errors';
import type { ChatQueryScope } from '@/lib/chat-queries';

export function NewMatterDialog({
  client,
  scope,
  open,
  onOpenChange,
  onSaved,
}: {
  client: MattersApi;
  scope: ChatQueryScope;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const nameRef = useRef<HTMLInputElement>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} initialFocus={nameRef}>
        <DialogHeader>
          <DialogTitle className="leading-[normal]">New matter</DialogTitle>
        </DialogHeader>
        {open ? (
          <NewMatterForm
            client={client}
            scope={scope}
            nameRef={nameRef}
            onCancel={() => onOpenChange(false)}
            onSaved={() => {
              onSaved();
              onOpenChange(false);
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function NewMatterForm({
  client,
  scope,
  nameRef,
  onCancel,
  onSaved,
}: {
  client: MattersApi;
  scope: ChatQueryScope;
  nameRef: RefObject<HTMLInputElement | null>;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const nameId = useId();
  const numberId = useId();
  const areaId = useId();
  const [name, setName] = useState('');
  const [matterNumber, setMatterNumber] = useState('');
  const [practiceArea, setPracticeArea] = useState('');
  const [busy, setBusy] = useState(false);
  const createIds = useRef(new Map<string, string>());
  const [failure, setFailure] = useState<'generic' | 'conflict' | null>(null);
  const [empty, setEmpty] = useState(false);
  const queryClient = useQueryClient();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const tooLong = (value: string, max: number) =>
    Array.from(value.trim()).length > max;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setEmpty(true);
      return;
    }
    if (
      tooLong(trimmed, 120) ||
      tooLong(matterNumber, 64) ||
      tooLong(practiceArea, 120)
    )
      return;
    setBusy(true);
    setFailure(null);
    const input = {
      name: trimmed,
      ...(matterNumber.trim() ? { matterNumber: matterNumber.trim() } : {}),
      ...(practiceArea.trim() ? { practiceArea: practiceArea.trim() } : {}),
    };
    const inputKey = JSON.stringify(input);
    let createId = createIds.current.get(inputKey);
    if (!createId) {
      createId = globalThis.crypto.randomUUID();
      createIds.current.set(inputKey, createId);
    }
    try {
      await client.create({ id: createId, ...input });
      if (!mounted.current || !isTenantScopeCurrent(queryClient, scope)) return;
      onSaved();
    } catch (error) {
      if (mounted.current && isTenantScopeCurrent(queryClient, scope)) {
        void queryClient.invalidateQueries({ queryKey: ['matters'] });
        setFailure(
          error instanceof ChatClientError && error.status === 409
            ? 'conflict'
            : 'generic',
        );
      }
    } finally {
      if (mounted.current && isTenantScopeCurrent(queryClient, scope))
        setBusy(false);
    }
  }

  return (
    <form className="grid gap-4" onSubmit={save}>
      <Field>
        <FieldLabel htmlFor={nameId}>Name</FieldLabel>
        <Input
          id={nameId}
          ref={nameRef}
          value={name}
          maxLength={240}
          disabled={busy}
          aria-invalid={
            empty || failure !== null || tooLong(name, 120) || undefined
          }
          onChange={(event) => {
            setName(event.currentTarget.value);
            setEmpty(false);
          }}
        />
        {empty ? <FieldError>Enter a matter name.</FieldError> : null}
        {tooLong(name, 120) ? (
          <FieldError>Names must be 120 characters or fewer.</FieldError>
        ) : null}
      </Field>
      <Field>
        <FieldLabel htmlFor={numberId} className="w-full">
          Client/matter number{' '}
          <span className="text-muted-foreground ml-auto text-[13px] font-normal">
            Optional
          </span>
        </FieldLabel>
        <Input
          id={numberId}
          value={matterNumber}
          maxLength={80}
          disabled={busy}
          aria-invalid={tooLong(matterNumber, 64) || undefined}
          onChange={(event) => setMatterNumber(event.currentTarget.value)}
        />
        {tooLong(matterNumber, 64) ? (
          <FieldError>
            Matter numbers must be 64 characters or fewer.
          </FieldError>
        ) : null}
      </Field>
      <Field>
        <FieldLabel htmlFor={areaId} className="w-full">
          Practice area{' '}
          <span className="text-muted-foreground ml-auto text-[13px] font-normal">
            Optional
          </span>
        </FieldLabel>
        <Input
          id={areaId}
          value={practiceArea}
          placeholder="e.g. Litigation"
          maxLength={120}
          disabled={busy}
          aria-invalid={tooLong(practiceArea, 120) || undefined}
          onChange={(event) => setPracticeArea(event.currentTarget.value)}
        />
        {tooLong(practiceArea, 120) ? (
          <FieldError>
            Practice areas must be 120 characters or fewer.
          </FieldError>
        ) : null}
      </Field>
      {failure === 'conflict' ? (
        <FieldError>
          This matter may already have been created. Check your matters list
          before trying again.
        </FieldError>
      ) : failure === 'generic' ? (
        <FieldError>The matter could not be created. Try again.</FieldError>
      ) : null}
      <DialogFooter className="mt-2 flex-row justify-end">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          <PlusIcon aria-hidden="true" />
          Create matter
        </Button>
      </DialogFooter>
    </form>
  );
}
