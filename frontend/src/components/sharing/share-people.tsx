'use client';

import type { ShareGrant, SharePerson, ShareRole } from './share-adapter';
import { Button } from '../ui/button';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { XIcon } from 'lucide-react';

const initials = (name: string) =>
  name
    .split(/\s+|@/)
    .map((word) => word[0] ?? '')
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();

export function SharePersonIdentity({ person }: { person: SharePerson }) {
  return (
    <>
      <div className="bg-muted text-muted-foreground flex size-8 flex-none items-center justify-center rounded-full text-xs font-medium uppercase">
        {initials(person.name || person.email)}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="line-clamp-2 text-sm leading-snug font-medium">
          {person.name}
        </span>
        <span
          className="text-muted-foreground truncate text-xs"
          title={person.email}
        >
          {person.email}
        </span>
      </div>
    </>
  );
}

export function SharePeople({
  owner,
  grants,
  roles,
  busy,
  errors,
  onRole,
  onRemove,
}: {
  owner: SharePerson | null;
  grants: readonly ShareGrant[];
  roles: readonly ShareRole[];
  busy: (key: string) => boolean;
  errors: Readonly<Record<string, string>>;
  onRole: (userId: string, role: ShareRole) => void;
  onRemove: (userId: string) => void;
}) {
  return (
    <ul
      className="flex flex-col gap-1"
      aria-label="People with access"
      data-share-rows
    >
      {owner ? (
        <li
          className="flex items-center gap-3 rounded-lg px-1 py-1.5"
          data-share-row
        >
          <SharePersonIdentity person={owner} />
          <span className="text-muted-foreground px-2 text-xs">Owner</span>
        </li>
      ) : null}
      {grants.map((row) => {
        const restricted = Boolean(row.restriction);
        const label = row.name || row.email;
        return (
          <li
            key={row.userId}
            data-share-row
            className={`flex flex-col gap-1 rounded-lg px-1 py-1.5 ${restricted ? 'opacity-60' : ''}`}
          >
            <div className="flex min-w-0 items-center gap-3">
              <SharePersonIdentity person={row} />
              {restricted ? (
                <span className="text-muted-foreground text-xs">
                  {row.restriction}
                </span>
              ) : row.role === 'read-only' ? (
                <>
                  <span className="text-muted-foreground px-2 text-xs">
                    Can view
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={busy(`remove:${row.userId}`)}
                    aria-label={`Remove ${label}`}
                    onClick={() => onRemove(row.userId)}
                    className="text-muted-foreground size-8"
                  >
                    <XIcon className="size-4" aria-hidden="true" />
                  </Button>
                </>
              ) : (
                <>
                  <Select
                    value={row.role}
                    disabled={busy(`role:${row.userId}`)}
                    onValueChange={(value) =>
                      onRole(row.userId, value as ShareRole)
                    }
                  >
                    <SelectTrigger
                      aria-label={`Role for ${label}`}
                      className="data-[size=default]:h-[30px] gap-1 rounded-lg px-2.5 text-[13px] font-medium [&>svg]:size-3.5!"
                    >
                      <SelectValue>
                        {row.role === 'editor' ? 'Editor' : 'Viewer'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {roles.map((role) => (
                          <SelectItem key={role} value={role}>
                            {role === 'editor' ? 'Editor' : 'Viewer'}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={busy(`remove:${row.userId}`)}
                    aria-label={`Remove ${label}`}
                    onClick={() => onRemove(row.userId)}
                    className="text-muted-foreground size-8"
                  >
                    <XIcon className="size-4" aria-hidden="true" />
                  </Button>
                </>
              )}
            </div>
            {errors[row.userId] ? (
              <p role="alert" className="text-destructive pl-11 text-xs">
                {errors[row.userId]}
              </p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
