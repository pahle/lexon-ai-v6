'use client';
import { useEffect, useState } from 'react';
import type * as contracts from '@lexon/contracts';
import { usageAuditApi } from '@/lib/usage-audit-api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';

function Metadata({ value }: { value: Record<string, unknown> }) {
  return (
    <code className="block max-w-md truncate text-xs text-muted-foreground">
      {JSON.stringify(value)}
    </code>
  );
}
function Rows({
  page,
  empty,
}: {
  page: contracts.AuditEventPage | null;
  empty: string;
}) {
  if (!page)
    return (
      <div role="status" aria-label="Loading activity" className="space-y-2">
        <span className="sr-only">Loading activity</span>
        {[92, 78, 84, 69].map((width) => (
          <div
            key={width}
            data-slot="skeleton"
            className="h-5 animate-pulse rounded-md bg-muted"
            style={{ width: `${width}%` }}
          />
        ))}
      </div>
    );
  if (!page.items.length)
    return (
      <p className="rounded-lg border p-4 text-sm text-muted-foreground">
        {empty}
      </p>
    );
  return (
    <div className="overflow-hidden rounded-lg border">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-left">
          <tr>
            <th className="px-3 py-2">Time</th>
            <th className="px-3 py-2">Event</th>
            <th className="px-3 py-2">Outcome</th>
            <th className="px-3 py-2">Metadata</th>
          </tr>
        </thead>
        <tbody>
          {page.items.map((row) => (
            <tr key={row.eventId} className="border-t">
              <td className="px-3 py-2 whitespace-nowrap">
                {new Date(row.occurredAt).toLocaleString()}
              </td>
              <td className="px-3 py-2 font-mono text-xs">{row.type}</td>
              <td className="px-3 py-2">{row.outcome}</td>
              <td className="px-3 py-2">
                <Metadata value={row.metadata} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function ExportPanel({
  scope,
  refreshKey,
}: {
  scope: 'personal' | 'organization';
  refreshKey: number;
}) {
  const [jobs, setJobs] = useState<contracts.AuditExportJob[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    usageAuditApi
      .exports()
      .then((page) => setJobs(page.items))
      .catch(() => undefined);
  }, [refreshKey]);
  const scoped = jobs.filter((job) => job.scope === scope);
  return (
    <section className="rounded-lg border p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="font-medium">CSV export</h3>
          <p className="text-sm text-muted-foreground">
            Exports are asynchronous, encrypted, audited, and downloadable for
            15 minutes.
          </p>
        </div>
        <Button
          variant="outline"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await usageAuditApi.requestExport({ scope, filters: {} });
            } finally {
              setBusy(false);
            }
          }}
        >
          Request export
        </Button>
      </div>
      {scoped.length ? (
        <ul className="mt-3 space-y-2 text-sm">
          {scoped.slice(0, 3).map((job) => (
            <li
              key={job.exportId}
              className="flex items-center justify-between gap-3"
            >
              <span>
                {job.status}
                {job.rowCount !== null ? ` · ${job.rowCount} rows` : ''}
              </span>
              {job.status === 'completed' ? (
                <a
                  className="text-primary underline"
                  href={`/api/audit/exports/${job.exportId}/download`}
                >
                  Download CSV
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
export function ActivitySettings() {
  const [page, setPage] = useState<contracts.AuditEventPage | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    usageAuditApi.personalAudit().then(setPage, () => setError(true));
  }, []);
  if (error)
    return (
      <div className="min-h-40">
        <h2 className="font-serif text-xl">My activity unavailable</h2>
        <p className="text-sm text-muted-foreground">
          Activity could not be loaded.
        </p>
      </div>
    );
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <header>
        <h2 className="font-serif text-xl">My activity</h2>
        <p className="text-sm text-muted-foreground">
          Append-only security and workspace events where you are actor or
          subject, across organizations. Ids and metadata only — never content.
        </p>
      </header>
      <Rows page={page} empty="No activity has been recorded yet." />
      <ExportPanel scope="personal" refreshKey={0} />
    </div>
  );
}
export function OrganizationAuditSettings({
  organizationId,
}: {
  organizationId: string;
}) {
  const [page, setPage] = useState<contracts.AuditEventPage | null>(null);
  const [actor, setActor] = useState('');
  const [error, setError] = useState(false);
  useEffect(() => {
    const query = actor ? `?actorUserId=${encodeURIComponent(actor)}` : '';
    usageAuditApi
      .organizationAudit(organizationId, query)
      .then(setPage, () => setError(true));
  }, [organizationId, actor]);
  if (error)
    return (
      <div className="min-h-40">
        <h2 className="font-serif text-xl">Audit unavailable</h2>
        <p className="text-sm text-muted-foreground">
          The organization audit log could not be loaded.
        </p>
      </div>
    );
  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <header>
        <h2 className="font-serif text-xl">Organization audit</h2>
        <p className="text-sm text-muted-foreground">
          Append-only, content-free events for this organization. Visible to
          owners and admins.
        </p>
      </header>
      <div className="flex max-w-md gap-2">
        <Input
          value={actor}
          onChange={(event) => setActor(event.target.value)}
          placeholder="Filter by actor user id"
          aria-label="Actor filter"
        />
        {actor ? (
          <Button variant="outline" onClick={() => setActor('')}>
            Clear
          </Button>
        ) : null}
      </div>
      <Rows page={page} empty="No organization audit events match." />
      <ExportPanel scope="organization" refreshKey={0} />
    </div>
  );
}
