'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import {
  parseSkillMd,
  serializeSkillMd,
  type OrgMemberSummary,
} from '@lexon/contracts';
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
import { ScopeBadge } from '@/components/sharing/scope-badge';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Textarea } from '../ui/textarea';
import { ErrorState, LoadingState, NoAccessState } from '@/components/states';
import { PageTitle } from '@/components/ui/page-title';
import { ConfirmDialog } from '../data-views';
import { ShareDialog } from '@/components/sharing/share-dialog';
import { skillShareAdapter } from '@/components/sharing/adapters/skill';
import { shareOwnerFromIdentity } from '@/components/sharing/share-adapter';
import { skillDisplayName } from './skill-display';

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
  const [license, setLicense] = useState('');
  const [compatibility, setCompatibility] = useState('');
  const [metadataText, setMetadataText] = useState('');
  const [editorMode, setEditorMode] = useState<'editor' | 'raw'>('editor');
  const [raw, setRaw] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const shareTriggerRef = useRef<HTMLButtonElement>(null);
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
      setLicense(detail.data.license ?? '');
      setCompatibility(detail.data.compatibility ?? '');
      setMetadataText(
        Object.entries(detail.data.metadata ?? {})
          .map(([key, value]) => `${key}: ${value}`)
          .join('\n'),
      );
    }
  }, [detail.data]);
  if (detail.isPending) return <LoadingState label="Loading skill…" />;
  if (detail.isError || !detail.data) {
    const status = (detail.error as { status?: unknown } | null)?.status;
    if (status === 403 || status === 404)
      return (
        <NoAccessState
          layout="route"
          title="Skill unavailable"
          text="You do not have access to this skill, or it no longer exists."
          action={{ label: 'Back to skills', href: '/skills' }}
        />
      );
    return (
      <div className="mx-auto flex w-full max-w-[860px] flex-col gap-3 px-4 pt-10">
        <PageTitle variant="record">Skill unavailable</PageTitle>
        <ErrorState
          layout="list"
          thing="this skill"
          onRetry={() => void detail.refetch()}
        />
        <div>
          <Button
            type="button"
            variant="outline"
            onClick={() => router.push('/skills')}
          >
            Back to skills
          </Button>
        </div>
      </div>
    );
  }
  const skill = detail.data;
  const editable = skill.canEdit;
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['skills'] });
  };
  const parseMetadata = () => {
    const metadata: Record<string, string> = {};
    for (const [index, line] of metadataText.split('\n').entries()) {
      if (!line.trim()) continue;
      const match = line.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/);
      if (!match || match[1] === undefined || match[2] === undefined)
        return null;
      metadata[match[1]] = match[2];
      if (index > 19) return null;
    }
    return Object.keys(metadata).length > 0 ? metadata : null;
  };
  const optional = (value: string) => {
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  };
  const rawSkill = () =>
    serializeSkillMd({
      name: skill.name,
      description: description.trim() || skill.description,
      ...(optional(license) ? { license: optional(license)! } : {}),
      ...(optional(compatibility)
        ? { compatibility: optional(compatibility)! }
        : {}),
      ...(parseMetadata() ? { metadata: parseMetadata()! } : {}),
      body,
    });
  const openRaw = () => {
    setRaw(rawSkill());
    setEditorMode('raw');
  };
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      let input;
      if (editorMode === 'raw') {
        const parsed = parseSkillMd(raw);
        if (!parsed.ok) {
          setError(
            `The raw SKILL.md frontmatter is invalid: ${parsed.errors.join('; ')}`,
          );
          return;
        }
        if (parsed.skill.frontmatter.name !== skill.name) {
          setError('The skill name cannot be changed after creation.');
          return;
        }
        input = {
          description: parsed.skill.frontmatter.description,
          license: parsed.skill.frontmatter.license ?? null,
          compatibility: parsed.skill.frontmatter.compatibility ?? null,
          metadata: parsed.skill.frontmatter.metadata ?? null,
          body: parsed.skill.body,
        };
      } else {
        const metadata = parseMetadata();
        if (metadata === null && metadataText.trim()) {
          setError('Use one metadata entry per line, formatted as key: value.');
          return;
        }
        input = {
          body,
          description: description.trim(),
          license: optional(license),
          compatibility: optional(compatibility),
          metadata,
        };
      }
      await client.update(skillKey, input);
      if (editorMode === 'raw') {
        const parsed = parseSkillMd(raw);
        if (parsed.ok) {
          setBody(parsed.skill.body);
          setDescription(parsed.skill.frontmatter.description);
          setLicense(parsed.skill.frontmatter.license ?? '');
          setCompatibility(parsed.skill.frontmatter.compatibility ?? '');
          setMetadataText(
            Object.entries(parsed.skill.frontmatter.metadata ?? {})
              .map(([key, value]) => `${key}: ${value}`)
              .join('\n'),
          );
        }
      }
      await refresh();
      setSaved(true);
    } catch {
      setSaved(false);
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
            <PageTitle variant="record">
              {skillDisplayName(skill.name)}
            </PageTitle>
            <ScopeBadge kind="skill" scope={skill.scope} />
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
            <span className="flex items-center gap-2">
              <Button
                type="button"
                onClick={() => void save()}
                disabled={saving}
              >
                <SaveIcon aria-hidden="true" />
                {saving ? 'Saving…' : 'Save'}
              </Button>
              {saving || saved ? (
                <span role="status" className="text-muted-foreground text-sm">
                  {saving ? 'Saving changes…' : 'All changes saved'}
                </span>
              ) : null}
            </span>
          ) : null}
          {skill.canManageShares ? (
            <Button
              ref={shareTriggerRef}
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
        aria-label="Skill frontmatter"
        className="border-border rounded-xl border p-4"
      >
        {editable ? (
          <div className="grid gap-3">
            <div className="grid gap-1">
              <label className="text-sm font-medium" htmlFor="skill-name">
                Skill key
              </label>
              <Input
                id="skill-name"
                aria-label="Skill key"
                value={skill.name}
                disabled
                className="font-mono"
              />
              <p className="text-muted-foreground text-xs">
                The exact machine-readable name Lexon loads. It cannot be
                changed after creation.
              </p>
            </div>
            <div className="grid gap-1">
              <label
                className="text-sm font-medium"
                htmlFor="skill-description"
              >
                Description
              </label>
              <Input
                id="skill-description"
                aria-label="Skill description"
                value={description}
                onChange={(event) => {
                  setSaved(false);
                  setDescription(event.target.value);
                }}
              />
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="grid gap-1">
                <label className="text-sm font-medium" htmlFor="skill-license">
                  License
                </label>
                <Input
                  id="skill-license"
                  aria-label="License"
                  value={license}
                  onChange={(event) => {
                    setSaved(false);
                    setLicense(event.target.value);
                  }}
                />
              </div>
              <div className="grid gap-1">
                <label
                  className="text-sm font-medium"
                  htmlFor="skill-compatibility"
                >
                  Compatibility
                </label>
                <Input
                  id="skill-compatibility"
                  aria-label="Compatibility"
                  value={compatibility}
                  onChange={(event) => {
                    setSaved(false);
                    setCompatibility(event.target.value);
                  }}
                />
              </div>
            </div>
            <div className="grid gap-1">
              <label className="text-sm font-medium" htmlFor="skill-metadata">
                Metadata
              </label>
              <Textarea
                id="skill-metadata"
                aria-label="Metadata"
                value={metadataText}
                onChange={(event) => {
                  setSaved(false);
                  setMetadataText(event.target.value);
                }}
                rows={3}
                className="font-mono text-[13px]"
                placeholder="practice_area: commercial-property"
              />
              <p className="text-muted-foreground text-xs">
                One key: value entry per line. Optional frontmatter may name
                license, compatibility, and metadata; allowed-tools is ignored
                for safety.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
              <div>
                <span className="block text-sm font-medium">Visibility</span>
                <span className="text-muted-foreground text-sm">
                  {skill.visibility === 'organization'
                    ? 'Organization'
                    : 'Private'}
                  {skill.visibility === 'organization'
                    ? ' — organization members can see and use it.'
                    : ' — only you and people explicitly shared.'}
                </span>
              </div>
              {skill.canManageShares ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setSharing(true)}
                >
                  Manage in Share
                </Button>
              ) : null}
            </div>
          </div>
        ) : (
          <dl className="grid gap-2 text-sm">
            <div>
              <dt className="font-medium">Scope</dt>
              <dd className="text-muted-foreground">
                <ScopeBadge
                  kind="skill"
                  scope={skill.scope}
                  className="mr-1 inline-flex"
                />
                {skill.scope === 'built_in'
                  ? 'Built-in skills are curated by Lexon and read-only. Duplicate to customize.'
                  : 'You can read this skill but not edit it.'}
              </dd>
            </div>
            <div>
              <dt className="font-medium">Skill key</dt>
              <dd className="text-muted-foreground font-mono text-[13px]">
                {skill.name}
              </dd>
            </div>
            <div>
              <dt className="font-medium">Visibility</dt>
              <dd className="text-muted-foreground">
                {skill.visibility === 'organization'
                  ? 'Available to organization members.'
                  : 'Private with explicit shares.'}
              </dd>
            </div>
            {skill.license ? (
              <div>
                <dt className="font-medium">License</dt>
                <dd className="text-muted-foreground">{skill.license}</dd>
              </div>
            ) : null}
          </dl>
        )}
      </section>
      <section
        aria-label="Skill instructions"
        className="border-border rounded-xl border p-4"
      >
        <div className="mb-3 flex items-center gap-2">
          <Button
            type="button"
            variant={editorMode === 'editor' ? 'default' : 'outline'}
            size="sm"
            aria-pressed={editorMode === 'editor'}
            onClick={() => setEditorMode('editor')}
          >
            Editor
          </Button>
          <Button
            type="button"
            variant={editorMode === 'raw' ? 'default' : 'outline'}
            size="sm"
            aria-pressed={editorMode === 'raw'}
            onClick={openRaw}
          >
            Raw SKILL.md
          </Button>
        </div>
        {editorMode === 'raw' ? (
          editable ? (
            <Textarea
              aria-label="Raw SKILL.md"
              value={raw}
              onChange={(event) => {
                setSaved(false);
                setRaw(event.target.value);
              }}
              rows={16}
              className="min-h-[320px] font-mono text-[13px]"
            />
          ) : (
            <pre
              aria-label="Raw SKILL.md"
              className="font-mono text-[13px] whitespace-pre-wrap"
            >
              {rawSkill()}
            </pre>
          )
        ) : editable ? (
          <>
            <label
              htmlFor="skill-body"
              className="mb-2 block text-sm font-medium"
            >
              SKILL.md body
            </label>
            <Textarea
              id="skill-body"
              value={body}
              onChange={(e) => {
                setSaved(false);
                setBody(e.target.value);
              }}
              rows={14}
              className="min-h-[280px] font-mono text-[13px]"
            />
            <div className="mt-1 flex justify-between gap-3">
              <span className="text-muted-foreground text-xs">
                Markdown supported. Optional frontmatter may name license,
                compatibility, and metadata; allowed-tools is ignored for
                safety.
              </span>
              <span className="text-muted-foreground text-xs whitespace-nowrap">
                {Array.from(body).length.toLocaleString('en-US')} / 24,000
              </span>
            </div>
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
        <ShareDialog
          adapter={skillShareAdapter({
            client,
            skill,
            owner: shareOwnerFromIdentity(
              queryClient.getQueryData<{
                user: { id: string; name: string; email: string };
              }>(['identity']),
            ),
          })}
          scope={scope}
          searchMembers={searchMembers}
          open={sharing}
          finalFocus={shareTriggerRef}
          onOpenChange={(open) => {
            setSharing(open);
            if (!open) void refresh();
          }}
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
        description={`“${skillDisplayName(skill.name)}” will be permanently deleted. This cannot be undone.`}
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
