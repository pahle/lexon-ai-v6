'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Clock3, TriangleAlert } from 'lucide-react';
import { lifecycleApi } from '@/lib/lifecycle-api';
import { SettingsHeading } from './settings-section';
import { Button } from '../ui/button';
import { Alert, AlertDescription, AlertTitle } from '../ui/alert';
import { LoadingState } from '../states/page-states';

function formatBytes(bytes: number | null): string {
  if (bytes === null) return 'unknown size';
  if (bytes >= 1_000_000) return `${Math.round(bytes / 1_000_000)} MB`;
  if (bytes >= 1_000) return `${Math.round(bytes / 1_000)} KB`;
  return `${bytes} bytes`;
}

export function PersonalExportSettings() {
  const queryClient = useQueryClient();
  const jobs = useQuery({
    queryKey: ['lifecycle', 'personal-exports'],
    queryFn: lifecycleApi.personalExports,
    retry: false,
    refetchInterval: (query) => {
      const latest = query.state.data?.items[0];
      return latest?.status === 'queued' || latest?.status === 'running'
        ? 2000
        : false;
    },
  });
  const request = useMutation({
    mutationFn: lifecycleApi.requestPersonalExport,
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['lifecycle', 'personal-exports'],
      });
    },
  });
  if (jobs.isPending) return <LoadingState message="Loading personal export" />;
  if (jobs.error)
    return (
      <section aria-labelledby="personal-export-heading">
        <SettingsHeading
          id="personal-export-heading"
          title="Personal export"
          description="Download the data that belongs to you."
          className="mb-3"
        />
        <Alert role="alert" variant="destructive">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>We could not load your export.</AlertTitle>
          <AlertDescription>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void jobs.refetch()}
            >
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      </section>
    );
  const latest = jobs.data.items[0];
  const active = latest?.status === 'queued' || latest?.status === 'running';
  const ready = latest?.status === 'completed';
  const expired = latest?.status === 'expired';
  const failed = latest?.status === 'failed';
  const remainingMinutes = latest?.expiresAt
    ? Math.max(
        0,
        Math.ceil((new Date(latest.expiresAt).getTime() - Date.now()) / 60000),
      )
    : null;
  return (
    <section
      aria-labelledby="personal-export-heading"
      className="flex flex-col"
    >
      <SettingsHeading
        id="personal-export-heading"
        title="Personal export"
        description="Request a ZIP of your profile, your conversations, documents you uploaded, memory, personal workflows, and quick actions. Organization content that does not belong to you is excluded."
        className="mb-3"
      />
      <div className="mt-3 flex gap-3 rounded-[12px] border border-border p-4">
        {active ? (
          <span
            className="size-4 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent"
            aria-hidden="true"
          />
        ) : expired ? (
          <Clock3
            className="size-[18px] shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        ) : (
          <Download
            className="size-[18px] shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        )}
        <div className="min-w-0 flex-1">
          {active ? (
            <>
              <b>Building your archive</b>
              <p className="mt-1 text-[13px] text-muted-foreground">
                Conversations, documents you uploaded, memory, personal
                workflows, and quick actions.
              </p>
            </>
          ) : ready ? (
            <>
              <b>Your export is ready</b>
              <p className="mt-1 text-[13px] text-muted-foreground">
                ZIP · {formatBytes(latest.byteCount)} · download expires 15
                minutes after completion
                {remainingMinutes !== null
                  ? `; ${remainingMinutes} minutes remain`
                  : ''}
                . Downloading is recorded in the audit log.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  nativeButton={false}
                  render={
                    <a
                      href={lifecycleApi.personalExportDownloadUrl(
                        latest.exportId,
                      )}
                      download
                    />
                  }
                >
                  Download ZIP
                </Button>
              </div>
            </>
          ) : expired ? (
            <>
              <b>Your export expired</b>
              <p className="mt-1 text-[13px] text-muted-foreground">
                Download links are valid for 15 minutes after completion.
                Request a fresh export.
              </p>
            </>
          ) : failed ? (
            <>
              <b>We could not build your export</b>
              <p className="mt-1 text-[13px] text-muted-foreground">
                Try again. If the problem continues, contact support.
              </p>
            </>
          ) : (
            <>
              <b>No export is ready</b>
              <p className="mt-1 text-[13px] text-muted-foreground">
                The archive never contains key material or other people's
                organization content. Downloads are authenticated and expire 15
                minutes after completion.
              </p>
            </>
          )}
        </div>
      </div>
      {request.error ? (
        <Alert role="alert" variant="destructive" className="mt-3">
          <AlertTitle>Unable to request export</AlertTitle>
          <AlertDescription>Please try again.</AlertDescription>
        </Alert>
      ) : null}
      {!active && !ready ? (
        <div className="mt-3.5 flex justify-end">
          <Button disabled={request.isPending} onClick={() => request.mutate()}>
            {request.isPending ? 'Requesting…' : 'Request export'}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
