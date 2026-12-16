'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { lifecycleApi } from '@/lib/lifecycle-api';
import {
  SettingsField,
  SettingsHeading,
  settingsDescriptionClass,
  settingsLabelClass,
} from './settings-section';
import { Input } from '../ui/input';
import { Button } from '../ui/button';
import { Alert, AlertDescription, AlertTitle } from '../ui/alert';
import { Badge } from '../ui/badge';
import { LoadingState } from '../states/page-states';

const categories = [
  [
    'conversationsRetentionDays',
    'Conversations',
    'Chats and their messages older than the period.',
  ],
  [
    'documentsRetentionDays',
    'Documents',
    'Uploaded documents, versions, chunks, and derived artifacts.',
  ],
  [
    'aiResultsRetentionDays',
    'AI results',
    'Terminal run artifacts not part of a surviving visible conversation.',
  ],
] as const;
type Values = Record<(typeof categories)[number][0], string>;
const toValues = (policy: {
  conversationsRetentionDays: number | null;
  documentsRetentionDays: number | null;
  aiResultsRetentionDays: number | null;
}): Values => ({
  conversationsRetentionDays:
    policy.conversationsRetentionDays?.toString() ?? '',
  documentsRetentionDays: policy.documentsRetentionDays?.toString() ?? '',
  aiResultsRetentionDays: policy.aiResultsRetentionDays?.toString() ?? '',
});
const date = (value: string) =>
  new Intl.DateTimeFormat('en', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(value));
const shortId = (value: string) => `${value.slice(0, 4)}…${value.slice(-2)}`;
const resourceDescription = (item: {
  resourceType: 'chat' | 'document' | 'tabular_review' | 'ai_run_artifacts';
  resourceId: string;
  documentVersionCount: number | null;
}) => {
  const id = shortId(item.resourceId);
  if (item.resourceType === 'document')
    return `Document ${id}${item.documentVersionCount === null ? '' : ` · ${item.documentVersionCount} ${item.documentVersionCount === 1 ? 'version' : 'versions'}`}`;
  if (item.resourceType === 'chat') return `Chat ${id}`;
  if (item.resourceType === 'tabular_review') return `Tabular review ${id}`;
  return `AI run artifacts ${id}`;
};

export function RetentionSettings({
  organizationId,
  canManage,
}: {
  organizationId: string;
  canManage: boolean;
}) {
  const queryClient = useQueryClient();
  const policy = useQuery({
    queryKey: ['tenant', organizationId, 'retention'],
    queryFn: () => lifecycleApi.retentionPolicy(organizationId),
    retry: false,
  });
  const warnings = useQuery({
    queryKey: ['tenant', organizationId, 'retention-warnings'],
    queryFn: () => lifecycleApi.retentionWarnings(organizationId),
    enabled: canManage,
    retry: false,
  });
  const [values, setValues] = useState<Values | null>(null);
  useEffect(() => {
    if (policy.data) setValues(toValues(policy.data));
  }, [policy.data]);
  const save = useMutation({
    mutationFn: () =>
      lifecycleApi.updateRetentionPolicy(organizationId, {
        conversationsRetentionDays: values?.conversationsRetentionDays
          ? Number(values.conversationsRetentionDays)
          : null,
        documentsRetentionDays: values?.documentsRetentionDays
          ? Number(values.documentsRetentionDays)
          : null,
        aiResultsRetentionDays: values?.aiResultsRetentionDays
          ? Number(values.aiResultsRetentionDays)
          : null,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['tenant', organizationId, 'retention'],
      });
    },
  });
  const retry = useMutation({
    mutationFn: () => lifecycleApi.retryRetentionFailures(organizationId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['tenant', organizationId, 'retention-warnings'],
      });
    },
  });
  if (policy.isPending)
    return <LoadingState message="Loading retention settings" />;
  if (policy.error)
    return (
      <Alert role="alert" variant="destructive">
        <AlertTitle>We could not load retention settings.</AlertTitle>
        <AlertDescription>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void policy.refetch()}
          >
            Try again
          </Button>
        </AlertDescription>
      </Alert>
    );
  if (!values) return <LoadingState message="Loading retention settings" />;
  const unlimited =
    !values.conversationsRetentionDays &&
    !values.documentsRetentionDays &&
    !values.aiResultsRetentionDays;
  const batch = warnings.data?.batches[0];
  return (
    <section aria-labelledby="retention-heading">
      <SettingsHeading
        id="retention-heading"
        title="Retention"
        description="Unlimited by default. When a period is set, owners and admins receive an itemized warning 7 days before deletion. Legal hold always wins."
        className="mb-3"
      />
      {unlimited ? (
        <Alert className="mb-3">
          <AlertTitle>Everything is currently retained forever.</AlertTitle>
          <AlertDescription>Automatic deletion is off.</AlertDescription>
        </Alert>
      ) : null}
      {categories.map(([key, title, description]) => (
        <SettingsField inline key={key}>
          <div>
            <div className={settingsLabelClass}>{title}</div>
            <div className={settingsDescriptionClass}>{description}</div>
          </div>
          <div className="flex items-center gap-2">
            <Input
              aria-label={`${title} retention days`}
              value={values[key]}
              disabled={!canManage}
              inputMode="numeric"
              className="w-24"
              placeholder="Unlimited"
              onChange={(event) =>
                setValues({
                  ...values,
                  [key]: event.target.value.replace(/[^0-9]/g, ''),
                })
              }
            />
            <span className="text-[13px] text-muted-foreground">days</span>
          </div>
        </SettingsField>
      ))}
      <div className="mt-4 flex items-center justify-between gap-3">
        <div>
          <b>Upcoming deletion warning</b>
          <p className="mt-1 text-[13px] text-muted-foreground">
            Deletion never starts before the warning window has elapsed.
          </p>
        </div>
        {canManage ? (
          <Button
            variant="outline"
            disabled={save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending ? 'Saving…' : 'Save retention'}
          </Button>
        ) : (
          <Badge>Read only</Badge>
        )}
      </div>
      {save.error ? (
        <Alert role="alert" variant="destructive" className="mt-3">
          <AlertTitle>Unable to save retention</AlertTitle>
        </Alert>
      ) : null}
      {batch && batch.failedCount > 0 ? (
        <Alert role="alert" variant="destructive" className="mt-3">
          <AlertTitle>
            {batch.failedCount} {batch.failedCount === 1 ? 'item' : 'items'}{' '}
            could not be deleted.
          </AlertTitle>
          <AlertDescription>
            Completed cleanup is not repeated; retries are idempotent and only
            the failed items remain pending.
          </AlertDescription>
          {canManage ? (
            <Button
              variant="outline"
              size="sm"
              disabled={retry.isPending}
              onClick={() => retry.mutate()}
            >
              {retry.isPending ? 'Retrying…' : 'Retry now'}
            </Button>
          ) : null}
        </Alert>
      ) : null}
      {batch ? (
        <>
          <Alert className="mt-3" role="status">
            <TriangleAlert aria-hidden="true" />
            <AlertTitle>
              Deletion warning sent {date(batch.warnedAt)}
            </AlertTitle>
            <AlertDescription>
              These items are scheduled for permanent deletion on{' '}
              {date(batch.deleteAfter)} unless retention changes or legal hold
              is set. Titles are visible only to members already entitled to see
              them.
            </AlertDescription>
          </Alert>
          {batch.items.map((item) => (
            <SettingsField inline key={item.id}>
              <div>
                <div className={settingsLabelClass}>
                  {item.title ??
                    `${item.resourceType} ${item.resourceId.slice(0, 4)}…${item.resourceId.slice(-2)}`}
                  {item.status === 'held' ? (
                    <>
                      {' '}
                      <Badge>Legal hold</Badge>
                    </>
                  ) : item.status === 'failed' ? (
                    <>
                      {' '}
                      <Badge variant="destructive">Deletion failed</Badge>
                    </>
                  ) : (
                    <>
                      {' '}
                      <Badge variant="secondary">
                        Deletes {date(item.deleteAfter)}
                      </Badge>
                    </>
                  )}
                </div>
                <div className={settingsDescriptionClass}>
                  {item.status === 'held'
                    ? `Skipped while held · ${item.resourceType} ${shortId(item.resourceId)}`
                    : item.status === 'failed'
                      ? `${item.failureCode ?? 'execution_failed'} · ${resourceDescription(item)}`
                      : resourceDescription(item)}
                </div>
              </div>
              {item.resourceType === 'document' &&
              item.documentProjectId &&
              item.title ? (
                <Button
                  variant="outline"
                  size="sm"
                  nativeButton={false}
                  render={
                    <a
                      href={
                        item.status === 'held'
                          ? `/matters/${item.documentProjectId}`
                          : `/matters/${item.documentProjectId}/documents/${item.resourceId}`
                      }
                    />
                  }
                >
                  {item.status === 'held' ? 'View hold' : 'Open'}
                </Button>
              ) : null}
            </SettingsField>
          ))}
        </>
      ) : (
        <div className="mt-3 rounded-[12px] border border-dashed border-border p-7 text-center">
          <b>No deletion is scheduled</b>
          <p className="m-0 text-[13px] text-muted-foreground">
            Warnings appear here before anything is deleted.
          </p>
        </div>
      )}
    </section>
  );
}
