'use client';

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { SparklesIcon, XIcon } from 'lucide-react';
import type { SkillSummary, SkillsApi } from '@/lib/skills-api';
import { DataTableCard } from '../data-views';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { ScopeBadge } from '@/components/sharing/scope-badge';
import { skillDisplayName } from './skill-display';

export function MatterPinnedSkillsCard({
  client,
  projectId,
  canWrite,
}: {
  client: SkillsApi;
  projectId: string;
  canWrite: boolean;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<SkillSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pins = useQuery({
    queryKey: ['skills', 'pins', projectId],
    queryFn: () => client.listPins(projectId),
    retry: false,
  });
  const pinKeys = useMemo(
    () => (pins.data?.pins ?? []).map((pin) => pin.skillKey),
    [pins.data],
  );
  const details = useQuery({
    queryKey: ['skills', 'pin-details', projectId, pinKeys],
    enabled: pins.isSuccess,
    queryFn: () => Promise.all(pinKeys.map((key) => client.read(key))),
  });
  const options = useQuery({
    queryKey: ['skills', 'pin-options', query],
    queryFn: ({ signal }) => client.list({ q: query }, signal),
    enabled: canWrite,
  });
  const count = pinKeys.length;
  const candidates = (options.data?.skills ?? []).filter(
    (skill) =>
      skill.enabled &&
      !pinKeys.includes(skill.key) &&
      (query.trim() === '' ||
        skillDisplayName(skill.name)
          .toLowerCase()
          .includes(query.trim().toLowerCase()) ||
        skill.name.toLowerCase().includes(query.trim().toLowerCase()) ||
        skill.description.toLowerCase().includes(query.trim().toLowerCase())),
  );
  const refresh = async () => {
    await queryClient.invalidateQueries({
      queryKey: ['skills', 'pins', projectId],
    });
    await queryClient.invalidateQueries({
      queryKey: ['skills', 'pin-details', projectId],
    });
  };
  const pin = async () => {
    if (!selected || count >= 8) return;
    setError(null);
    try {
      await client.pin(projectId, selected.key);
      setSelected(null);
      setQuery('');
      await refresh();
    } catch {
      setError('The skill could not be pinned. Check access and try again.');
    }
  };
  const unpin = async (key: string) => {
    setError(null);
    try {
      await client.unpin(projectId, key);
      await refresh();
    } catch {
      setError('The skill could not be unpinned. Try again.');
    }
  };
  return (
    <div data-sk-pins>
      <DataTableCard title="Pinned skills">
        <div className="flex flex-col gap-3 px-4 pt-3 pb-4 md:px-5">
          <div className="flex items-start justify-between gap-3">
            <p className="text-muted-foreground text-[13px] leading-[1.5]">
              Pinned skills appear first in chat for this matter. Lexon still
              loads a skill only when it is relevant or explicitly attached.
            </p>
            <span className="border-border text-muted-foreground rounded-full border px-2 py-0.5 text-xs whitespace-nowrap">
              {count} / 8
            </span>
          </div>
          {pins.isError || details.isError ? (
            <p role="alert" className="text-destructive text-sm">
              Pinned skills could not be loaded.
            </p>
          ) : null}
          <ul className="divide-border divide-y">
            {(details.data ?? []).map((skill) => (
              <li key={skill.key} className="flex items-center gap-2.5 py-2">
                <SparklesIcon
                  aria-hidden="true"
                  className="text-muted-foreground size-4 shrink-0"
                />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-medium">
                    {skillDisplayName(skill.name)}
                  </span>
                  <span className="text-muted-foreground truncate text-xs">
                    <ScopeBadge
                      kind="skill"
                      scope={skill.scope}
                      className="mr-1 inline-flex"
                    />
                    Pinned for this matter
                  </span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    router.push(`/skills/${encodeURIComponent(skill.key)}`)
                  }
                >
                  Open
                </Button>
                {canWrite ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Unpin ${skillDisplayName(skill.name)}`}
                    onClick={() => void unpin(skill.key)}
                    className="text-muted-foreground size-7 rounded-full"
                  >
                    <XIcon aria-hidden="true" className="size-4" />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {canWrite ? (
            <div className="flex flex-col gap-2">
              <div className="flex gap-2">
                <div className="relative min-w-0 flex-1">
                  <Input
                    aria-label="Pin a skill"
                    value={query}
                    disabled={count >= 8}
                    placeholder={
                      count >= 8
                        ? 'Pin limit reached'
                        : 'Pin an accessible skill…'
                    }
                    onChange={(event) => {
                      setQuery(event.target.value);
                      setSelected(null);
                    }}
                  />
                  {query.trim() && candidates.length > 0 ? (
                    <div className="bg-popover border-border absolute bottom-full z-30 mb-1 max-h-44 w-full overflow-auto rounded-lg border p-1 shadow-lg">
                      {candidates.slice(0, 6).map((skill) => (
                        <Button
                          key={skill.key}
                          type="button"
                          variant="ghost"
                          data-pin-option
                          onClick={() => {
                            setSelected(skill);
                            setQuery(skillDisplayName(skill.name));
                          }}
                          className="h-auto w-full items-center justify-start gap-2 rounded-md px-2 py-1.5 text-left text-sm"
                        >
                          <span className="min-w-0 flex-1 truncate">
                            {skillDisplayName(skill.name)}
                          </span>
                          <ScopeBadge kind="skill" scope={skill.scope} />
                        </Button>
                      ))}
                    </div>
                  ) : null}
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={!selected || count >= 8}
                  onClick={() => void pin()}
                >
                  Pin skill
                </Button>
              </div>
              {count >= 8 ? (
                <p className="text-muted-foreground text-xs">
                  Unpin a skill before adding another.
                </p>
              ) : null}
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          ) : null}
        </div>
      </DataTableCard>
    </div>
  );
}
