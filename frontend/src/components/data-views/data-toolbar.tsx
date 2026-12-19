'use client';

import { SearchIcon, XIcon } from 'lucide-react';
import { useEffect, useRef, useState, type FC, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group';

/**
 * Debounced search (nothing is sent under `minLength` characters, except
 * clearing the box), facet slots, Reset, and right-side tools.
 */
export const DataToolbar: FC<{
  query: string;
  onQuery: (query: string) => void;
  onReset: () => void;
  facets?: ReactNode;
  hasFilters?: boolean;
  right?: ReactNode;
  placeholder?: string;
  minLength?: number;
  debounceMs?: number;
}> = ({
  query,
  onQuery,
  onReset,
  facets,
  hasFilters,
  right,
  placeholder = 'Search',
  minLength = 2,
  debounceMs = 300,
}) => {
  const [text, setText] = useState(query);
  const textRef = useRef(query);
  const sent = useRef(query);
  const latest = useRef(onQuery);
  useEffect(() => {
    latest.current = onQuery;
  });
  // Follow the URL when it changes elsewhere (Reset, back/forward).
  useEffect(() => {
    // A stale response must never overwrite trailing keystrokes. A clean
    // input still follows external navigation/reset; dirty text wins until
    // the parent catches up with exactly what the user typed.
    const clean = textRef.current === sent.current;
    const caughtUp = textRef.current === query;
    sent.current = query;
    if (clean || caughtUp) {
      textRef.current = query;
      setText(query);
    }
  }, [query]);
  useEffect(() => {
    const value = text.trim();
    if (value === sent.current || (value !== '' && value.length < minLength))
      return;
    const timer = setTimeout(() => {
      sent.current = value;
      latest.current(value);
    }, debounceMs);
    return () => clearTimeout(timer);
  }, [text, minLength, debounceMs]);
  return (
    <div
      data-slot="data-toolbar"
      className="flex flex-wrap items-center gap-2 px-4 py-3 md:px-5 md:py-3.5"
    >
      <InputGroup className="h-9 w-full md:w-[280px]">
        <InputGroupAddon>
          <SearchIcon aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput
          type="search"
          aria-label={placeholder}
          placeholder={placeholder}
          value={text}
          onChange={(event) => {
            textRef.current = event.target.value;
            setText(event.target.value);
          }}
        />
      </InputGroup>
      {facets}
      {query || hasFilters ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            textRef.current = '';
            sent.current = '';
            setText('');
            onReset();
          }}
          className="text-muted-foreground h-9 px-2.5 text-[13px]"
        >
          <XIcon className="size-3.5" aria-hidden="true" />
          Reset
        </Button>
      ) : null}
      <span className="hidden flex-1 md:block" />
      {right}
    </div>
  );
};
