'use client';

import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import type { OrgMemberSummary } from '@lexon/contracts';
import {
  CopyIcon,
  FileTextIcon,
  MessagesSquareIcon,
  PlusIcon,
  SaveIcon,
  Share2Icon,
  TrashIcon,
} from 'lucide-react';
import type { SkillsApi } from '@/lib/skills-api';
import type { SkillOrgScope } from './new-skill-dialog';
import { SkillScopeBadge } from './skill-scope-badge';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Textarea } from '../ui/textarea';
import { LoadingState } from '../states/page-states';
import { ConfirmDialog } from '../data-views';
import { SkillShareDialog } from './skill-share-dialog';

export function SkillDetailPage({
  client,
  scope,
  skillKey,
  searchMembers,
}: {
  client: SkillsApi;
  scope: SkillOrgScope;
  skillKey: string;
  searchMembers?:
    | ((q: string, signal?: AbortSignal) => Promise<OrgMemberSummary[]>)
    | undefined;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const detail = useQuery({
    queryKey: ['skills', 'detail', scope.orgId, skillKey],
    queryFn: () => client.read(skillKey),
    retry: false,
  });
  const [body, setBody] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [referenceEditor, setReferenceEditor] = useState<{
    path: string;
    content: string;
    isNew: boolean;
  } | null>(null);
  const [deletingReference, setDeletingReference] = useState<string | null>(
    null,
  );
  useEffect(() => {
    if (detail.data) {
      setBody(detail.data.body);
      setDescription(detail.data.description);
    }
  }, [detail.data]);
  if (detail.isPending) return <LoadingState message="Loading skill…" />;
  if (detail.isError || !detail.data)
    return (
      <p role="alert" className="p-6">
        This skill could not be opened.
      </p>
    );
  const skill = detail.data;
  const editable = skill.canEdit;
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['skills'] });
  };
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await client.update(skillKey, { body, description });
      await refresh();
    } catch {
      setError('The skill could not be saved. Try again.');
    } finally {
      setSaving(false);
    }
  };
  const canonicalReferencePath = (input: string) => {
    const leaf = input
      .trim()
      .replace(/^references\//, '')
      .replace(/^\/+/, '');
    return /^[a-z0-9]+(-[a-z0-9]+)*\.(md|txt)$/.test(leaf)
      ? `references/${leaf}`
      : null;
  };
  const saveReference = async () => {
    if (!referenceEditor) return;
    const path = canonicalReferencePath(referenceEditor.path);
    if (!path) {
      setError(
        'Reference filenames use lowercase letters, numbers, hyphens, and .md or .txt.',
      );
      return;
    }
    setError(null);
    try {
      await client.putReference(skillKey, {
        path,
        content: referenceEditor.content,
      });
      setReferenceEditor(null);
      await refresh();
      await queryClient.invalidateQueries({
        queryKey: ['skills', 'detail', scope.orgId, skillKey],
      });
    } catch {
      setError('The reference could not be saved. Try again.');
    }
  };
  const duplicate = async () => {
    try {
      const copy = await client.duplicate(skillKey, {
        scope: skill.scope === 'organization' ? 'organization' : 'personal',
      });
      await refresh();
      router.push(`/skills/${encodeURIComponent(copy.key)}`);
    } catch {
      setError('The skill could not be duplicated. Try again.');
    }
  };
  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-1 flex-col gap-5 px-6 py-6 max-md:px-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">
              {skill.name}
            </h1>
            <SkillScopeBadge scope={skill.scope} />
            {!editable ? (
              <span className="text-muted-foreground text-sm">read-only</span>
            ) : null}
          </div>
          <p className="text-muted-foreground mt-1 text-sm">
            {skill.description}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              router.push(`/chat/new?skillKey=${encodeURIComponent(skill.key)}`)
            }
          >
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
          {editable ? (
            <Button type="button" onClick={() => void save()} disabled={saving}>
              <SaveIcon aria-hidden="true" />
              {saving ? 'Saving…' : 'Save'}
            </Button>
          ) : null}
          {skill.canManageShares ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => setSharing(true)}
            >
              <Share2Icon aria-hidden="true" />
              Share
            </Button>
          ) : null}
          {skill.canDelete ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleting(true)}
            >
              <TrashIcon aria-hidden="true" />
              Delete
            </Button>
          ) : null}
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
      <section
        aria-label="Skill instructions"
        className="border-border rounded-xl border p-4"
      >
        {editable ? (
          <>
            <label
              htmlFor="skill-body"
              className="mb-2 block text-sm font-medium"
            >
              SKILL.md
            </label>
            <Textarea
              id="skill-body"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={14}
              className="min-h-[280px] font-mono text-[13px]"
            />
          </>
        ) : (
          <pre className="font-mono text-[13px] whitespace-pre-wrap">
            {skill.body}
          </pre>
        )}
      </section>
      <section
        aria-label="References"
        className="border-border rounded-xl border p-4"
      >
        <div className="mb-1 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-medium">References</h2>
            <p className="text-muted-foreground text-sm">
              Loaded only when Lexon needs them, never inserted into every run.
            </p>
          </div>
          {editable ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                setReferenceEditor({ path: '', content: '', isNew: true })
              }
            >
              <PlusIcon aria-hidden="true" />
              Add reference
            </Button>
          ) : null}
        </div>
        {referenceEditor ? (
          <div
            data-skill-reference-editor
            className="border-border bg-muted/20 mb-3 flex flex-col gap-2 rounded-lg border p-3"
          >
            <label
              className="text-sm font-medium"
              htmlFor="skill-reference-path"
            >
              Reference filename
            </label>
            <Input
              id="skill-reference-path"
              value={referenceEditor.path}
              disabled={!referenceEditor.isNew}
              onChange={(event) =>
                setReferenceEditor((current) =>
                  current ? { ...current, path: event.target.value } : current,
                )
              }
              placeholder="termination-checklist.md"
              className="font-mono"
            />
            <label
              className="text-sm font-medium"
              htmlFor="skill-reference-content"
            >
              Reference content
            </label>
            <Textarea
              id="skill-reference-content"
              value={referenceEditor.content}
              onChange={(event) =>
                setReferenceEditor((current) =>
                  current
                    ? { ...current, content: event.target.value }
                    : current,
                )
              }
              rows={8}
              className="font-mono text-[13px]"
            />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setReferenceEditor(null)}
              >
                Cancel
              </Button>
              <Button type="button" onClick={() => void saveReference()}>
                Save reference
              </Button>
            </div>
          </div>
        ) : null}
        <ul className="divide-border divide-y">
          {skill.references.map((ref) => (
            <li key={ref.path} className="flex items-center gap-2 py-2 text-sm">
              <FileTextIcon className="size-4" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate font-mono">
                {ref.path}
              </span>
              {editable ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setReferenceEditor({
                        path: ref.path,
                        content: ref.content,
                        isNew: false,
                      })
                    }
                  >
                    Edit reference
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Delete reference ${ref.path}`}
                    onClick={() => setDeletingReference(ref.path)}
                  >
                    <TrashIcon aria-hidden="true" />
                    Delete reference
                  </Button>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
      {skill.canManageShares ? (
        <SkillShareDialog
          client={client}
          skill={skill}
          open={sharing}
          onOpenChange={setSharing}
          searchMembers={searchMembers ?? (async () => [])}
          onSaved={() => void refresh()}
        />
      ) : null}
      <ConfirmDialog
        open={deletingReference !== null}
        onOpenChange={(open) => {
          if (!open) setDeletingReference(null);
        }}
        title="Delete this reference?"
        description={`${deletingReference ?? 'This reference'} will be permanently deleted.`}
        confirmLabel="Delete reference"
        icon={TrashIcon}
        destructive
        onConfirm={() => {
          if (!deletingReference) return;
          void client
            .deleteReference(skill.key, deletingReference)
            .then(async () => {
              setDeletingReference(null);
              await refresh();
              await queryClient.invalidateQueries({
                queryKey: ['skills', 'detail', scope.orgId, skillKey],
              });
            })
            .catch(() =>
              setError('The reference could not be deleted. Try again.'),
            );
        }}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this skill?"
        description={`“${skill.name}” will be permanently deleted. This cannot be undone.`}
        confirmLabel="Delete skill"
        icon={TrashIcon}
        destructive
        onConfirm={() => {
          void client
            .remove(skill.key)
            .then(() => router.push('/skills'))
            .catch(() =>
              setError('The skill could not be deleted. Try again.'),
            );
        }}
      />
    </div>
  );
}
