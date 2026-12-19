'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { SparklesIcon, XIcon } from 'lucide-react';
import { createSkillsClient, type SkillSummary } from '@/lib/skills-api';
import { cn } from '@/lib/utils';
import { ScopeBadge } from '@/components/sharing/scope-badge';

export interface ComposerSkillSelection {
  readonly key: string;
  readonly name: string;
  readonly scope: SkillSummary['scope'];
}

export function ComposerSkillChip({
  name,
  scope,
  onRemove,
}: {
  readonly name: string;
  readonly scope: SkillSummary['scope'];
  readonly onRemove: () => void;
}) {
  return (
    <span
      data-sk-chip
      className="bg-muted border-border flex h-[30px] min-w-0 max-w-full items-center gap-1.5 self-start rounded-[9px] border py-0 pr-1 pl-2 text-[13px] font-medium"
    >
      <SparklesIcon
        aria-hidden="true"
        className="text-muted-foreground size-3.5 shrink-0"
      />
      <span className="min-w-0 truncate">{name}</span>
      <ScopeBadge kind="skill" scope={scope} className="shrink-0" />
      <button
        type="button"
        aria-label={`Remove ${name}`}
        onClick={(event) => {
          event.stopPropagation();
          onRemove();
        }}
        className="text-muted-foreground hover:text-foreground focus-visible:outline-ring -mr-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-1"
      >
        <XIcon aria-hidden="true" className="size-3.5" />
      </button>
    </span>
  );
}

export function useSkillOptions(open: boolean) {
  const [options, setOptions] = useState<readonly SkillSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const client = useMemo(() => createSkillsClient({ baseUrl: '/api' }), []);
  useEffect(() => {
    if (!open || options !== null) return;
    let cancelled = false;
    const controller = new AbortController();
    void client
      .list({}, controller.signal)
      .then((result) => {
        if (!cancelled)
          setOptions(result.skills.filter((skill) => skill.enabled));
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [client, open, options]);
  return { options, failed };
}

export function ComposerSkillPicker({
  selectedSkills,
  onChange,
  disabled = false,
}: {
  readonly selectedSkills: readonly ComposerSkillSelection[];
  readonly onChange: (skills: ComposerSkillSelection[]) => void;
  readonly disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const { options, failed } = useSkillOptions(open);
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
  const toggle = (skill: SkillSummary) => {
    const existing = selectedSkills.find((item) => item.key === skill.key);
    if (existing)
      onChange(selectedSkills.filter((item) => item.key !== skill.key));
    else if (selectedSkills.length < 4)
      onChange([
        ...selectedSkills,
        { key: skill.key, name: skill.name, scope: skill.scope },
      ]);
  };
  return (
    <div ref={rootRef} className="relative flex min-w-0 items-center">
      <button
        type="button"
        aria-label="Attach skills"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          'text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:outline-ring inline-flex size-8 items-center justify-center rounded-full focus-visible:outline-2 disabled:opacity-40',
          selectedSkills.length > 0 && 'text-foreground',
        )}
      >
        <SparklesIcon aria-hidden="true" className="size-[15px]" />
      </button>
      {open ? (
        <div
          data-sk-picker
          role="dialog"
          aria-label="Choose skills"
          className="bg-popover border-border absolute bottom-9 left-0 z-40 max-h-64 w-80 max-w-[calc(100vw-32px)] overflow-auto rounded-xl border p-1 shadow-lg"
        >
          <p className="text-muted-foreground px-2.5 pt-2 pb-1 text-xs">
            Skills — attach up to 4
          </p>
          {failed ? (
            <p className="text-muted-foreground px-2.5 py-2 text-sm">
              Skills could not be loaded.
            </p>
          ) : options === null ? (
            <div aria-hidden="true" className="flex flex-col gap-1.5 p-1.5">
              <div className="bg-muted h-8 animate-pulse rounded-md" />
              <div className="bg-muted h-8 animate-pulse rounded-md" />
              <span className="sr-only">Loading skills…</span>
            </div>
          ) : options.length === 0 ? (
            <p className="text-muted-foreground px-2.5 py-2 text-sm">
              No enabled skills are available yet.
            </p>
          ) : (
            options.map((skill) => {
              const selected = selectedSkills.some(
                (item) => item.key === skill.key,
              );
              const capped = !selected && selectedSkills.length >= 4;
              return (
                <button
                  key={skill.key}
                  type="button"
                  data-sk-option
                  aria-pressed={selected}
                  disabled={capped}
                  onClick={() => toggle(skill)}
                  className={cn(
                    'hover:bg-accent focus-visible:outline-ring flex w-full min-w-0 items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm focus-visible:outline-2 disabled:opacity-45',
                    selected && 'bg-accent/60',
                  )}
                >
                  <SparklesIcon
                    aria-hidden="true"
                    className="text-muted-foreground size-3.5 shrink-0"
                  />
                  <span className="min-w-0 flex-1 truncate">{skill.name}</span>
                  <ScopeBadge
                    kind="skill"
                    scope={skill.scope}
                    className="shrink-0"
                  />
                </button>
              );
            })
          )}
          <Link
            href="/skills?new=1"
            className="text-muted-foreground hover:bg-accent hover:text-foreground mt-1 flex items-center gap-2 rounded-lg border-t border-border/60 px-2.5 py-2 text-sm"
          >
            <SparklesIcon aria-hidden="true" className="size-3.5" />
            New skill
          </Link>
        </div>
      ) : null}
    </div>
  );
}
