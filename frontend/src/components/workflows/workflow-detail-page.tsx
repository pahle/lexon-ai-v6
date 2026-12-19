'use client';

import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import {
  CopyIcon,
  MessagesSquareIcon,
  TrashIcon,
  UsersIcon,
} from 'lucide-react';
import {
  WORKFLOW_INSTRUCTIONS_MAX_CHARS,
  type WorkflowDetail,
} from '@lexon/contracts';
import type { WorkflowsApi } from '@/lib/workflows-api';
import type { MattersApi } from '@/lib/matters-api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Textarea } from '../ui/textarea';
import { ConfirmDialog } from '../data-views';
import { ErrorState, LoadingState, NoAccessState } from '@/components/states';
import { PageTitle } from '@/components/ui/page-title';
import { ScopeBadge } from '@/components/sharing/scope-badge';
import { ShareDialog } from '@/components/sharing/share-dialog';
import { workflowShareAdapter } from '@/components/sharing/adapters/workflow';
import { shareOwnerFromIdentity } from '@/components/sharing/share-adapter';
import type { WorkflowOrgScope } from './new-workflow-dialog';

export function WorkflowDetailPage({
  client,
  mattersClient,
  scope,
  workflowId,
}: {
  client: WorkflowsApi;
  mattersClient: MattersApi;
  scope: WorkflowOrgScope;
  workflowId: string;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const detail = useQuery({
    queryKey: ['workflows', scope.orgId, 'detail', workflowId],
    queryFn: () => client.read(workflowId),
    retry: false,
  });

  if (detail.isPending) return <LoadingState label="Loading workflow…" />;
  if (detail.isError || !detail.data) {
    const status = (detail.error as { status?: unknown } | null)?.status;
    if (status === 403 || status === 404)
      return (
        <NoAccessState
          layout="route"
          title="Workflow unavailable"
          text="You do not have access to this workflow, or it no longer exists."
          action={{ label: 'Back to workflows', href: '/workflows' }}
        />
      );
    return (
      <div className="mx-auto flex w-full max-w-[860px] flex-col gap-3 px-4 pt-10">
        <PageTitle variant="record">Workflow unavailable</PageTitle>
        <ErrorState
          layout="list"
          thing="this workflow"
          onRetry={() => void detail.refetch()}
        />
        <div>
          <Button
            type="button"
            variant="outline"
            onClick={() => router.push('/workflows')}
          >
            Back to workflows
          </Button>
        </div>
      </div>
    );
  }
  return (
    <WorkflowDetailBody
      client={client}
      mattersClient={mattersClient}
      workflow={detail.data}
      scope={scope}
      onChanged={() =>
        void queryClient.invalidateQueries({
          queryKey: ['workflows', scope.orgId],
        })
      }
    />
  );
}

function WorkflowDetailBody({
  client,
  mattersClient,
  workflow,
  scope,
  onChanged,
}: {
  client: WorkflowsApi;
  mattersClient: MattersApi;
  workflow: WorkflowDetail;
  scope: WorkflowOrgScope;
  onChanged: () => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const canEdit = workflow.canEdit;
  const [edits, setEdits] = useState({
    title: workflow.title,
    description: workflow.description ?? '',
    practiceArea: workflow.practiceArea ?? '',
    jurisdictions: workflow.jurisdictions.join(', '),
    instructions: workflow.instructions,
  });
  // Reset the form when a different workflow loads.
  const [forId, setForId] = useState(workflow.id);
  if (forId !== workflow.id) {
    setForId(workflow.id);
    setEdits({
      title: workflow.title,
      description: workflow.description ?? '',
      practiceArea: workflow.practiceArea ?? '',
      jurisdictions: workflow.jurisdictions.join(', '),
      instructions: workflow.instructions,
    });
  }
  const [sharing, setSharing] = useState(false);
  const shareTriggerRef = useRef<HTMLButtonElement>(null);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const save = useMutation({
    mutationFn: async () => {
      const jurisdictions = edits.jurisdictions
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)
        .slice(0, 10);
      return client.update(workflow.id, {
        title: edits.title.trim(),
        ...(edits.description.trim()
          ? { description: edits.description.trim() }
          : {}),
        instructions: edits.instructions.trim(),
        ...(edits.practiceArea.trim()
          ? { practiceArea: edits.practiceArea.trim() }
          : {}),
        jurisdictions: jurisdictions.length ? jurisdictions : ['Indonesia'],
      });
    },
    onSuccess: async () => {
      setSaved(true);
      setActionError(null);
      await queryClient.invalidateQueries({ queryKey: ['workflows'] });
      onChanged();
      setTimeout(() => setSaved(false), 2500);
    },
    onError: () => {
      setActionError(
        'The workflow could not be saved. Check the fields and try again.',
      );
    },
  });

  const updateEdits = (patch: Partial<typeof edits>) => {
    setSaved(false);
    setEdits((current) => ({ ...current, ...patch }));
  };
  const instructionChars = Array.from(edits.instructions.trim()).length;

  const runInChat = () => router.push(`/chat/new?workflowId=${workflow.id}`);
  const duplicate = async () => {
    setActionError(null);
    try {
      const copy = await client.duplicate(workflow.id, {
        scope: workflow.scope === 'organization' ? 'organization' : 'personal',
      });
      await queryClient.invalidateQueries({ queryKey: ['workflows'] });
      router.push(`/workflows/${copy.id}`);
    } catch {
      setActionError('The workflow could not be duplicated. Try again.');
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-[860px] flex-col gap-5 px-4 pt-5 pb-10 md:px-6 md:pt-7">
      <div className="flex flex-col items-stretch gap-4 md:flex-row md:items-start md:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <PageTitle variant="record">{workflow.title}</PageTitle>
            <ScopeBadge kind="workflow" scope={workflow.scope} />
          </div>
          {workflow.description ? (
            <p className="text-muted-foreground text-sm leading-[1.55]">
              {workflow.description}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {canEdit ? (
            <>
              <span className="flex items-center gap-2">
                <Button
                  type="button"
                  disabled={save.isPending}
                  onClick={() => save.mutate()}
                >
                  {save.isPending ? 'Saving…' : 'Save'}
                </Button>
                {save.isPending || saved ? (
                  <span role="status" className="text-muted-foreground text-sm">
                    {save.isPending ? 'Saving changes…' : 'All changes saved'}
                  </span>
                ) : null}
              </span>
              <Button type="button" variant="outline" onClick={runInChat}>
                <MessagesSquareIcon aria-hidden="true" />
                Run in chat
              </Button>
              {workflow.canManageShares ? (
                <Button
                  ref={shareTriggerRef}
                  type="button"
                  variant="outline"
                  onClick={() => setSharing(true)}
                >
                  <UsersIcon aria-hidden="true" />
                  Share
                </Button>
              ) : null}
              {workflow.canDelete ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDeleting(true)}
                >
                  <TrashIcon aria-hidden="true" />
                  Delete
                </Button>
              ) : null}
            </>
          ) : (
            <>
              <Button type="button" onClick={runInChat}>
                <MessagesSquareIcon aria-hidden="true" />
                Run in chat
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => void duplicate()}
              >
                <CopyIcon aria-hidden="true" />
                Duplicate
              </Button>
            </>
          )}
        </div>
      </div>
      {actionError ? (
        <p role="alert" className="text-destructive text-sm">
          {actionError}
        </p>
      ) : null}
      <div className="border-border flex flex-col gap-4 rounded-xl border p-4 md:p-5">
        {canEdit ? (
          <>
            <DetailField label="Title">
              <Input
                aria-label="Workflow title"
                value={edits.title}
                onChange={(event) => updateEdits({ title: event.target.value })}
                className="md:w-[320px]"
              />
            </DetailField>
            <DetailField label="Description">
              <Input
                aria-label="Workflow description"
                value={edits.description}
                onChange={(event) =>
                  updateEdits({ description: event.target.value })
                }
                className="md:w-[320px]"
              />
            </DetailField>
            <DetailField label="Practice area">
              <Input
                aria-label="Practice area"
                value={edits.practiceArea}
                onChange={(event) =>
                  updateEdits({ practiceArea: event.target.value })
                }
                className="md:w-[200px]"
              />
            </DetailField>
            <DetailField label="Jurisdictions">
              <Input
                aria-label="Jurisdictions"
                value={edits.jurisdictions}
                onChange={(event) =>
                  updateEdits({ jurisdictions: event.target.value })
                }
                className="md:w-[200px]"
              />
            </DetailField>
          </>
        ) : (
          <>
            <div className="flex flex-col gap-1">
              <span className="text-sm font-medium">Scope</span>
              <p className="text-muted-foreground text-sm">
                <ScopeBadge kind="workflow" scope={workflow.scope} />{' '}
                {workflow.scope === 'built_in'
                  ? 'Built-in workflows are curated by Lexon and read-only. Duplicate to customize.'
                  : 'You have read-only access to this workflow.'}
              </p>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="flex flex-col gap-1">
                <span className="text-sm font-medium">Practice area</span>
                <span className="text-muted-foreground text-sm capitalize">
                  {workflow.practiceArea ?? '—'}
                </span>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-sm font-medium">Jurisdiction</span>
                <span className="text-muted-foreground text-sm">
                  {workflow.jurisdictions.join(', ') || '—'}
                </span>
              </div>
            </div>
          </>
        )}
      </div>
      <div
        className="border-border flex flex-col gap-3 rounded-xl border p-4 md:p-5"
        data-wf-instructions
      >
        <h2 className="text-sm font-medium">Instructions</h2>
        {canEdit ? (
          <>
            <Textarea
              aria-label="Workflow instructions"
              rows={12}
              value={edits.instructions}
              onChange={(event) =>
                updateEdits({ instructions: event.target.value })
              }
              className="min-h-[220px] font-mono text-[13px]"
            />
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground text-xs">
                Markdown supported. The instructions guide the AI procedure when
                this workflow runs.
              </span>
              <span className="text-muted-foreground text-xs" data-wf-counter>
                {instructionChars.toLocaleString()} /{' '}
                {WORKFLOW_INSTRUCTIONS_MAX_CHARS.toLocaleString()}
              </span>
            </div>
          </>
        ) : (
          <div className="text-sm leading-[1.6] whitespace-pre-wrap">
            {workflow.instructions}
          </div>
        )}
      </div>
      <ShareDialog
        adapter={workflowShareAdapter({
          client,
          workflow,
          owner: shareOwnerFromIdentity(
            queryClient.getQueryData<{
              user: { id: string; name: string; email: string };
            }>(['identity']),
          ),
        })}
        scope={scope}
        open={sharing}
        finalFocus={shareTriggerRef}
        searchMembers={(query, signal) =>
          mattersClient.searchMembers({ q: query }, signal)
        }
        onOpenChange={(open) => {
          setSharing(open);
          if (!open) onChanged();
        }}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(false);
        }}
        title="Delete this workflow?"
        description={`“${workflow.title}” will be permanently deleted. Chats that already ran it keep their applied-workflow record. This cannot be undone.`}
        confirmLabel="Delete workflow"
        icon={TrashIcon}
        destructive
        onConfirm={() => {
          void client
            .remove(workflow.id)
            .then(async () => {
              await queryClient.invalidateQueries({ queryKey: ['workflows'] });
              router.push('/workflows');
            })
            .catch(() => {
              setActionError('The workflow could not be deleted. Try again.');
              setDeleting(false);
            });
        }}
      />
    </div>
  );
}

function DetailField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5 md:flex-row md:items-center md:gap-4">
      <span className="w-28 flex-none text-sm font-medium">{label}</span>
      {children}
    </div>
  );
}
