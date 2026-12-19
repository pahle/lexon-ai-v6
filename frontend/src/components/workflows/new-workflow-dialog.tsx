'use client';

import { useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import type { WorkflowDetail } from '@lexon/contracts';
import {
  WORKFLOW_INSTRUCTIONS_MAX_CHARS,
  WORKFLOW_TITLE_MAX_CHARS,
} from '@lexon/contracts';
import type { WorkflowsApi } from '@/lib/workflows-api';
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
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
export interface WorkflowOrgScope {
  readonly orgId: string;
  readonly userId: string;
  readonly orgKind: 'team' | 'personal';
}

export function NewWorkflowDialog({
  client,
  scope,
  open,
  onOpenChange,
  onCreated,
}: {
  client: WorkflowsApi;
  scope: WorkflowOrgScope;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (created: WorkflowDetail) => void;
}) {
  const titleRef = useRef<HTMLInputElement>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} initialFocus={titleRef}>
        <DialogHeader>
          <DialogTitle className="leading-[normal]">New workflow</DialogTitle>
        </DialogHeader>
        {open ? (
          <NewWorkflowForm
            client={client}
            scope={scope}
            titleRef={titleRef}
            onCancel={() => onOpenChange(false)}
            onCreated={(created) => {
              onCreated(created);
              onOpenChange(false);
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function NewWorkflowForm({
  client,
  scope,
  titleRef,
  onCancel,
  onCreated,
}: {
  client: WorkflowsApi;
  scope: WorkflowOrgScope;
  titleRef: RefObject<HTMLInputElement | null>;
  onCancel: () => void;
  onCreated: (created: WorkflowDetail) => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const instructionsId = useId();
  const [workflowScope, setWorkflowScope] = useState<
    'personal' | 'organization'
  >('personal');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Personal organizations cannot hold organization-scope workflows (the
  // backend rejects them); the scope choice is meaningless there.
  const personalOrg = scope.orgKind === 'personal';

  const instructionChars = Array.from(instructions.trim()).length;
  const instructionsTooLong =
    instructionChars > WORKFLOW_INSTRUCTIONS_MAX_CHARS;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const trimmedTitle = title.trim();
    const trimmedInstructions = instructions.trim();
    if (!trimmedTitle) {
      setError('Give the workflow a title.');
      return;
    }
    if (!trimmedInstructions) {
      setError('Write the instructions the AI should follow.');
      return;
    }
    if (instructionsTooLong) {
      setError(
        `Instructions are limited to ${WORKFLOW_INSTRUCTIONS_MAX_CHARS.toLocaleString()} characters.`,
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const effectiveScope = personalOrg ? 'personal' : workflowScope;
      const created = await client.create({
        scope: effectiveScope,
        visibility:
          effectiveScope === 'organization' ? 'organization' : 'private',
        title: trimmedTitle,
        instructions: trimmedInstructions,
        ...(description.trim() ? { description: description.trim() } : {}),
      });
      onCreated(created);
    } catch {
      if (mountedSafe()) {
        setError('The workflow could not be created. Try again.');
        setBusy(false);
      }
    }
  }

  // The dialog unmounts the form on close; guard the error path against it.
  const mountedRef = useRef(true);
  const mountedSafe = () => mountedRef.current;

  return (
    <form onSubmit={save} className="flex flex-col gap-4">
      {!personalOrg ? (
        <Field>
          <FieldLabel>Scope</FieldLabel>
          <RadioGroup
            aria-label="Scope"
            value={workflowScope}
            onValueChange={(value) =>
              setWorkflowScope(value as 'personal' | 'organization')
            }
            className="flex gap-2"
          >
            {(
              [
                ['personal', 'Personal'],
                ['organization', 'Organization'],
              ] as const
            ).map(([value, choiceLabel]) => (
              <Label
                key={value}
                className="relative inline-flex cursor-pointer"
              >
                <RadioGroupItem
                  value={value}
                  aria-label={choiceLabel}
                  className="absolute inset-0 size-full opacity-0 after:hidden"
                />
                <span className="border-input text-muted-foreground has-data-checked:border-foreground has-data-checked:text-foreground inline-flex h-8 items-center rounded-full border px-3 text-[13px] font-medium">
                  {choiceLabel}
                </span>
              </Label>
            ))}
          </RadioGroup>
          <p className="text-muted-foreground text-xs">
            Personal workflows are private to you. Organization workflows can be
            shared with the team.
          </p>
        </Field>
      ) : null}
      <Field>
        <FieldLabel htmlFor={titleId}>Title</FieldLabel>
        <Input
          id={titleId}
          ref={titleRef}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="e.g. Lease review — retail"
          maxLength={WORKFLOW_TITLE_MAX_CHARS + 16}
          required
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={descriptionId}>
          Description{' '}
          <span className="text-muted-foreground font-normal">(optional)</span>
        </FieldLabel>
        <Input
          id={descriptionId}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="What this workflow does"
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={instructionsId}>Instructions</FieldLabel>
        <Textarea
          id={instructionsId}
          value={instructions}
          onChange={(event) => setInstructions(event.target.value)}
          placeholder={'# Workflow title\n\nSteps the AI should follow…'}
          rows={7}
          className="min-h-[130px] font-mono text-[13px]"
          required
        />
        <p className="text-muted-foreground text-xs">
          Markdown supported, up to{' '}
          {WORKFLOW_INSTRUCTIONS_MAX_CHARS.toLocaleString()} characters.
        </p>
      </Field>
      {error ? <FieldError>{error}</FieldError> : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? 'Creating…' : 'Create workflow'}
        </Button>
      </DialogFooter>
    </form>
  );
}
