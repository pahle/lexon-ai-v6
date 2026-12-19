'use client';

import { useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import { parseSkillMd } from '@lexon/contracts';
import type { SkillDetail, SkillsApi } from '@/lib/skills-api';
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

export interface SkillOrgScope {
  readonly orgId: string;
  readonly userId: string;
  readonly orgKind: 'team' | 'personal';
}

export function NewSkillDialog({
  client,
  scope,
  open,
  onOpenChange,
  onCreated,
}: {
  client: SkillsApi;
  scope: SkillOrgScope;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (created: SkillDetail) => void;
}) {
  const nameRef = useRef<HTMLInputElement>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} initialFocus={nameRef}>
        <DialogHeader>
          <DialogTitle className="leading-[normal]">New skill</DialogTitle>
        </DialogHeader>
        {open ? (
          <NewSkillForm
            client={client}
            scope={scope}
            nameRef={nameRef}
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

function NewSkillForm({
  client,
  scope,
  nameRef,
  onCancel,
  onCreated,
}: {
  client: SkillsApi;
  scope: SkillOrgScope;
  nameRef: RefObject<HTMLInputElement | null>;
  onCancel: () => void;
  onCreated: (created: SkillDetail) => void;
}) {
  const nameId = useId();
  const descriptionId = useId();
  const bodyId = useId();
  const [skillScope, setSkillScope] = useState<'personal' | 'organization'>(
    'personal',
  );
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [body, setBody] = useState('');
  const [license, setLicense] = useState<string | undefined>(undefined);
  const [compatibility, setCompatibility] = useState<string | undefined>(
    undefined,
  );
  const [metadata, setMetadata] = useState<Record<string, string> | undefined>(
    undefined,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const personalOrg = scope.orgKind === 'personal';
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const trimmedName = name.trim();
    const trimmedBody = body.trim();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(trimmedName)) {
      setError(
        'Use lowercase letters, numbers, and hyphens for the skill name.',
      );
      return;
    }
    if (!trimmedBody) {
      setError('Write or paste the SKILL.md content.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const effectiveScope = personalOrg ? 'personal' : skillScope;
      const created = await client.create({
        scope: effectiveScope,
        visibility:
          effectiveScope === 'organization' ? 'organization' : 'private',
        name: trimmedName,
        description: description.trim() || trimmedName,
        ...(license ? { license } : {}),
        ...(compatibility ? { compatibility } : {}),
        ...(metadata ? { metadata } : {}),
        body: trimmedBody,
      });
      onCreated(created);
    } catch {
      setError('The skill could not be created. Try again.');
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save} className="flex flex-col gap-4">
      {!personalOrg ? (
        <Field>
          <FieldLabel>Visibility</FieldLabel>
          <RadioGroup
            aria-label="Visibility"
            value={skillScope}
            onValueChange={(value) =>
              setSkillScope(value as 'personal' | 'organization')
            }
            className="flex gap-2"
          >
            {(['personal', 'organization'] as const).map((value) => {
              const choiceLabel =
                value === 'personal' ? 'Personal' : 'Organization';
              return (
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
              );
            })}
          </RadioGroup>
          <p className="text-muted-foreground text-xs">
            Personal skills are private. Organization skills can be shared and
            enabled for the team.
          </p>
        </Field>
      ) : null}
      <Field>
        <FieldLabel htmlFor={nameId}>Name</FieldLabel>
        <Input
          id={nameId}
          ref={nameRef}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="lease-termination-firm"
          required
        />
        <p className="text-muted-foreground text-xs">
          Lowercase letters, numbers, and hyphens. This is the exact name Lexon
          loads.
        </p>
      </Field>
      <Field>
        <FieldLabel htmlFor={descriptionId}>Description</FieldLabel>
        <Input
          id={descriptionId}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="When Lexon should use this skill"
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={bodyId}>SKILL.md</FieldLabel>
        <Textarea
          id={bodyId}
          value={body}
          onChange={(e) => {
            const value = e.target.value;
            if (value.startsWith('---')) {
              const parsed = parseSkillMd(value);
              if (parsed.ok) {
                setName(parsed.skill.frontmatter.name);
                setDescription(parsed.skill.frontmatter.description);
                setLicense(parsed.skill.frontmatter.license);
                setCompatibility(parsed.skill.frontmatter.compatibility);
                setMetadata(parsed.skill.frontmatter.metadata);
                setBody(parsed.skill.body);
                return;
              }
            }
            setBody(value);
          }}
          rows={8}
          className="min-h-[140px] font-mono text-[13px]"
          placeholder={'# Skill name\n\nInstructions Lexon should follow…'}
          required
        />
        <p className="text-muted-foreground text-xs">
          You can paste a complete SKILL.md with frontmatter. Reference files
          are added after creation.
        </p>
      </Field>
      {error ? <FieldError>{error}</FieldError> : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? 'Creating…' : 'Create skill'}
        </Button>
      </DialogFooter>
    </form>
  );
}
