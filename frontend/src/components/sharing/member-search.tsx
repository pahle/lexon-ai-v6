'use client';

import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useQuery } from '@tanstack/react-query';
import { SearchIcon } from 'lucide-react';
import type { OrgMemberSummary } from '@lexon/contracts';
import { tenantKey, type TenantScope } from '@/lib/tenant-queries';
import { Button } from '../ui/button';
import { Spinner } from '../ui/spinner';
import { Input } from '../ui/input';
import { ErrorState } from '../states';

export function useDebouncedValue(value: string, debounceMs: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    if (debounced === value) return;
    const timer = setTimeout(() => setDebounced(value), debounceMs);
    return () => clearTimeout(timer);
  }, [debounced, debounceMs, value]);
  return debounced;
}

export function useOrgMemberSearch({
  scope,
  query,
  searchMembers,
  debounceMs = 250,
}: {
  scope: TenantScope;
  query: string;
  searchMembers: (
    query: string,
    signal?: AbortSignal,
  ) => Promise<OrgMemberSummary[]>;
  debounceMs?: number;
}) {
  const debounced = useDebouncedValue(query, debounceMs).trim();
  const searchController = useMemo(
    () => ({ query: debounced, controller: new AbortController() }),
    [debounced],
  );
  useEffect(
    () => () => searchController.controller.abort(),
    [searchController],
  );
  return {
    debounced,
    results: useQuery({
      queryKey: tenantKey(scope, 'member-search', debounced),
      queryFn: ({ signal }) =>
        searchMembers(
          debounced,
          AbortSignal.any([signal, searchController.controller.signal]),
        ),
      enabled: debounced.length > 0,
      retry: false,
    }),
  };
}

function focusCandidate(root: HTMLElement | null, index: number) {
  const candidates = [
    ...(root?.querySelectorAll<HTMLButtonElement>('[data-member-candidate]') ??
      []),
  ];
  if (candidates.length === 0) return;
  candidates[Math.max(0, Math.min(index, candidates.length - 1))]?.focus();
}

export function MemberSearch({
  scope,
  query,
  onQueryChange,
  searchMembers,
  excludeUserIds,
  onPick,
  debounceMs = 250,
  disabled = false,
  inputRef,
}: {
  scope: TenantScope;
  query: string;
  onQueryChange: (query: string) => void;
  searchMembers: (
    query: string,
    signal?: AbortSignal,
  ) => Promise<OrgMemberSummary[]>;
  excludeUserIds: ReadonlySet<string>;
  onPick: (member: OrgMemberSummary) => void;
  debounceMs?: number;
  disabled?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const [draft, setDraft] = useState(query);
  const lastExternal = useRef(query);
  useEffect(() => {
    if (query !== lastExternal.current) {
      lastExternal.current = query;
      setDraft(query);
    }
  }, [query]);
  const change = (next: string) => {
    lastExternal.current = next;
    setDraft(next);
    onQueryChange(next);
  };
  const { debounced, results } = useOrgMemberSearch({
    scope,
    query: draft,
    searchMembers,
    debounceMs,
  });
  const candidates = useMemo(
    () =>
      (results.data ?? []).filter(
        (member) => !excludeUserIds.has(member.userId),
      ),
    [excludeUserIds, results.data],
  );
  const searching = debounced.length > 0;
  const rootRef = useRef<HTMLDivElement>(null);
  const pick = (member: OrgMemberSummary) => {
    onPick(member);
    change('');
  };
  return (
    <div ref={rootRef} className="flex flex-col gap-2" data-member-search>
      <div className="relative">
        <SearchIcon
          aria-hidden="true"
          className="text-muted-foreground absolute top-2.5 left-3 size-4"
        />
        <Input
          ref={inputRef}
          aria-label="Add people by name or email"
          value={draft}
          disabled={disabled}
          onChange={(event) => change(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              focusCandidate(rootRef.current, 0);
            } else if (event.key === 'Enter' && candidates.length > 0) {
              event.preventDefault();
              pick(candidates[0]!);
            }
          }}
          placeholder="Add people by name or email"
          className="pl-9"
        />
      </div>
      {searching && results.isPending ? (
        <p role="status" className="text-muted-foreground px-1 text-sm">
          <Spinner aria-hidden="true" className="inline size-3.5" /> Searching
          members…
        </p>
      ) : null}
      {searching && results.isError ? (
        <ErrorState
          layout="inline"
          thing="organization members"
          error={results.error}
          onRetry={() => void results.refetch()}
        />
      ) : null}
      {searching && results.isSuccess && candidates.length === 0 ? (
        <p className="text-muted-foreground px-1 text-sm">
          No members found for “{debounced}”.
        </p>
      ) : null}
      {searching && candidates.length > 0 ? (
        <ul className="border-border divide-border max-h-36 divide-y overflow-y-auto rounded-lg border">
          {candidates.slice(0, 6).map((member) => (
            <li key={member.userId}>
              <Button
                type="button"
                variant="ghost"
                disabled={disabled}
                data-member-candidate
                onClick={() => pick(member)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    focusCandidate(
                      rootRef.current,
                      candidates.indexOf(member) + 1,
                    );
                  } else if (event.key === 'ArrowUp') {
                    event.preventDefault();
                    focusCandidate(
                      rootRef.current,
                      candidates.indexOf(member) - 1,
                    );
                  }
                }}
                className="h-auto w-full flex-col items-start rounded-none px-3 py-2 text-left"
              >
                <span className="max-w-full line-clamp-2 text-sm leading-snug font-medium">
                  {member.name}
                </span>
                <span className="text-muted-foreground max-w-full truncate text-xs">
                  {member.email}
                </span>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
