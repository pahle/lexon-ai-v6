'use client';

import { Textarea } from '@/components/ui/textarea';
import { ComposerReason, sendLabel } from '@/components/chat/composer-reason';
import { ChatSkeleton } from '@/components/chat/chat-skeleton';
import { PlaceholderHighlightTextarea } from '@/components/chat/placeholder-highlight-textarea';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { TooltipIconButton } from '@/components/assistant-ui/elements/tooltip-icon-button';
import { Thread } from '@/components/assistant-ui/elements/thread.aui';
import { ChatRuntime } from './chat-runtime';
import type { ChatApi, ChatTree } from '@lexon/contracts';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { toast } from 'sonner';
import { MAX_PROMPT_BYTES, promptByteLength } from '@/lib/chat-limits';
import { ArrowUpIcon, Brain as BrainIcon } from 'lucide-react';
import { consumeChatSearchHighlight } from '@/lib/chat-search-highlight';
import { ChatClientError, QuotaExceededClientError } from '@/lib/chat-errors';
import {
  emitQuotaBlocked,
  emitQuotaWarning,
  QuotaNotice,
  useQuotaUxState,
} from '@/lib/quota-events';
import { WorkspaceNotFound } from '@/components/states/workspace-not-found';
import { useWorkspace } from '@/components/shell/workspace-provider';
import { chatListQueryKey } from '@/lib/chat-queries';
import { composerClasses } from '@/components/chat/composer-styles';
import { cn } from 'cn';
import { ChatGreeting } from '@/components/chat/chat-greeting';
import { QuickActionsPills } from '@/components/chat/quick-actions-pills';
import { QuickActionsManageDialog } from '@/components/chat/quick-actions-manage';
import {
  ComposerDocumentChip,
  ComposerDocumentPicker,
} from '@/components/chat/composer-document';
import {
  ComposerWorkflowChip,
  ComposerWorkflowPicker,
  WorkflowSlashMenu,
  useWorkflowOptions,
  type ComposerWorkflowSelection,
} from '@/components/chat/composer-workflow';
import { rankWorkflows, slashQuery } from '@/lib/workflow-menu';
import {
  ComposerSkillChip,
  ComposerSkillPicker,
  type ComposerSkillSelection,
} from '@/components/chat/composer-skill';
import { createWorkflowsClient } from '@/lib/workflows-api';
import { createSkillsClient } from '@/lib/skills-api';
import { createMattersClient } from '@/lib/matters-api';
import {
  ComposerUploadChips,
  createMatterComposerUploadApi,
  createPersonalLibraryComposerUploadApi,
  useComposerUploads,
} from '@/components/chat/composer-upload';

export { MAX_PROMPT_BYTES, promptByteLength } from '@/lib/chat-limits';

type ChatViewProps = {
  readonly chatId?: string;
  readonly actorScope: string;
  readonly displayName: string;
  readonly client: ChatApi;
  readonly orgId: string;
  readonly userId: string;
  readonly onNavigate?: (path: string) => void;
  /** Workflow to attach on a fresh chat (the /chat/new?workflowId= boot). */
  readonly bootWorkflowId?: string;
  readonly bootSkillKey?: string;
  /** F13: bind a first-message creation to one tabular review. */
  readonly bootTabularReviewId?: string;
};

type PendingCreateIdentity = {
  readonly chatId: string;
  readonly userMessageId: string;
  readonly requestId: string;
  readonly text: string;
  readonly effort: 'high' | 'max';
  readonly documentVersionId?: string;
  readonly workflowId?: string;
  readonly skillKeys?: readonly string[];
  readonly tabularReviewId?: string;
};

// B-19: a refreshed tree identical to the mounted one must not allocate a new
// state object — the runtime and thread re-render for nothing otherwise.
// Structural deep equality over the JSON-shaped tree (plain objects, arrays,
// scalars).
function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (
    typeof a !== 'object' ||
    a === null ||
    typeof b !== 'object' ||
    b === null
  )
    return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((item, index) => deepEqual(item, b[index]));
  }
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(b, key) &&
      deepEqual(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key],
      ),
  );
}

export function treesEqual(a: ChatTree, b: ChatTree): boolean {
  return deepEqual(a, b);
}

export function ChatView(props: ChatViewProps) {
  return (
    <ChatViewSession
      key={`${props.actorScope}:${props.chatId ?? 'new'}`}
      {...props}
    />
  );
}

function ChatViewSession({
  chatId,
  actorScope,
  displayName,
  client,
  orgId,
  userId,
  onNavigate,
  bootWorkflowId,
  bootSkillKey,
  bootTabularReviewId,
}: ChatViewProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { setChatTitle, chatTitleRefreshVersion, identity } = useWorkspace();
  const titleRequestVersion = useRef(0);
  const observedTitleRefreshVersion = useRef(chatTitleRefreshVersion);
  const [tree, setTree] = useState<ChatTree | null>(null);
  // The validator the last non-poll tree write carried (the initial GET); the
  // poll seeds its stored tag from it so a tag never describes another tree.
  const [treeEtag, setTreeEtag] = useState<string | null>(null);
  const [loading, setLoading] = useState(chatId !== undefined);
  const [loadError, setLoadError] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [text, setText] = useState('');
  const [effort, setEffort] = useState<'high' | 'max'>('high');
  const [selectedDocument, setSelectedDocument] = useState<{
    versionId: string;
    name: string;
  } | null>(null);
  const uploadProjectId =
    chatId && tree
      ? (tree as Partial<{ projectId: string }>).projectId
      : undefined;
  const uploadApi = useMemo(
    () =>
      uploadProjectId
        ? createMatterComposerUploadApi(uploadProjectId)
        : createPersonalLibraryComposerUploadApi(),
    [uploadProjectId],
  );
  const composerUploads = useComposerUploads(uploadApi);
  const mattersClient = useMemo(
    () => createMattersClient({ baseUrl: '/api' }),
    [],
  );
  const matterAccess = useQuery({
    queryKey: ['matters', orgId, uploadProjectId, 'detail'],
    queryFn: () => mattersClient.detail(uploadProjectId!),
    enabled: uploadProjectId !== undefined,
    staleTime: 30_000,
  });
  const chatUploadContextKnown = !chatId || tree !== null;
  const uploadDisabledReason = !chatUploadContextKnown
    ? 'Wait until the chat finishes loading.'
    : uploadProjectId !== undefined
      ? matterAccess.isPending
        ? 'Checking matter access…'
        : matterAccess.data?.myRole === 'viewer'
          ? 'You have view-only access to this matter.'
          : undefined
      : undefined;
  const [selectedWorkflow, setSelectedWorkflow] =
    useState<ComposerWorkflowSelection | null>(null);
  const [selectedSkills, setSelectedSkills] = useState<
    readonly ComposerSkillSelection[]
  >([]);
  const [managingQuickActions, setManagingQuickActions] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState(false);
  const quotaUx = useQuotaUxState();
  const [reconnecting, setReconnecting] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pendingCreateIdentity = useRef<PendingCreateIdentity | null>(null);
  const bytes = promptByteLength(text);
  // S8 slash menu: the token is `/` at composer position 0 (or after leading
  // whitespace) running to the first whitespace; deleting it closes silently.
  const slash = slashQuery(text);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [slashActive, setSlashActive] = useState(0);
  const slashOpen = slash !== null && !slashDismissed && !chatId;
  const { options: workflowOptions } = useWorkflowOptions(slashOpen);
  const slashRows = slashOpen
    ? rankWorkflows(workflowOptions ?? [], slash ?? '')
    : [];
  const slashListboxId = 'wf-slash-listbox';
  // The first match is auto-highlighted; reset when the token changes.
  const slashTokenRef = useRef<string | null>(null);
  if ((slash ?? null) !== slashTokenRef.current) {
    slashTokenRef.current = slash ?? null;
    if (slashActive !== 0) setSlashActive(0);
    if (slashDismissed) setSlashDismissed(false);
  }
  const commitWorkflow = (workflow: ComposerWorkflowSelection) => {
    setSelectedWorkflow(workflow);
    setText('');
    setSlashDismissed(false);
    textareaRef.current?.focus();
  };

  // Boot path: /chat/new?workflowId= validates through the hydration endpoint
  // and attaches the chip; invalid or revoked ids drop silently (spec §7).
  const bootedRef = useRef(false);
  useEffect(() => {
    if (!bootWorkflowId || bootedRef.current || chatId) return;
    bootedRef.current = true;
    const workflows = createWorkflowsClient({ baseUrl: '/api' });
    void workflows
      .read(bootWorkflowId)
      .then((workflow) => {
        setSelectedWorkflow({
          id: workflow.id,
          title: workflow.title,
          scope: workflow.scope,
          slug: workflow.slug,
        });
      })
      .catch(() => undefined);
  }, [bootWorkflowId, chatId]);

  // Boot path from a skill detail page: validate and attach one explicit chip.
  const bootedSkillRef = useRef(false);
  useEffect(() => {
    if (!bootSkillKey || bootedSkillRef.current || chatId) return;
    bootedSkillRef.current = true;
    const skills = createSkillsClient({ baseUrl: '/api' });
    void skills
      .read(bootSkillKey)
      .then((skill) => {
        if (!skill.enabled) return;
        setSelectedSkills((current) =>
          current.some((item) => item.key === skill.key)
            ? current
            : [
                ...current,
                { key: skill.key, name: skill.name, scope: skill.scope },
              ],
        );
      })
      .catch(() => undefined);
  }, [bootSkillKey, chatId]);

  const refreshActiveTree = useCallback(
    (signal: AbortSignal, ifNoneMatch: string | undefined) => {
      if (!chatId) throw new Error('This conversation is not available.');
      return client.get(chatId, { signal, ifNoneMatch });
    },
    [chatId, client],
  );
  const updateCanonicalTree = useCallback((nextTree: ChatTree) => {
    setTree((current) => {
      if (current !== null && treesEqual(current, nextTree)) return current;
      // F6 §10: stream frames can carry a bare ChatTree — keep the reader
      // fields the last full detail fetch published so access never flickers
      // back to owner chrome mid-session.
      const prev = current as Partial<{
        access: 'owner' | 'reader';
        ownerName: string;
        projectId: string;
        projectName: string;
      }> | null;
      if (prev?.access === 'reader' && !('access' in nextTree)) {
        return {
          ...nextTree,
          access: prev.access,
          ownerName: prev.ownerName,
          projectId: prev.projectId,
          projectName: prev.projectName,
        } as ChatTree;
      }
      return nextTree;
    });
  }, []);

  useEffect(() => {
    if (!chatId) return;
    let mounted = true;
    const requestVersion = ++titleRequestVersion.current;
    setLoading(true);
    void client
      .get(chatId)
      .then((result) => {
        if (result.notModified) return;
        if (mounted) {
          setTree(result.tree);
          setTreeEtag(result.etag);
          if (requestVersion === titleRequestVersion.current)
            setChatTitle(chatId, actorScope, result.tree.title, {
              access: result.tree.access,
              projectBound: result.tree.projectName !== undefined,
              projectId: result.tree.projectId,
              projectName: result.tree.projectName,
            });
        }
      })
      .catch((error: unknown) => {
        if (mounted && error instanceof ChatClientError && error.status === 404)
          setNotFound(true);
        else if (mounted) setLoadError(true);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [actorScope, chatId, client, setChatTitle]);

  useEffect(() => {
    if (
      !chatId ||
      chatTitleRefreshVersion === observedTitleRefreshVersion.current
    )
      return;
    observedTitleRefreshVersion.current = chatTitleRefreshVersion;
    let current = true;
    const requestVersion = ++titleRequestVersion.current;
    void client
      .get(chatId)
      .then((result) => {
        if (result.notModified) return;
        if (current && requestVersion === titleRequestVersion.current)
          setChatTitle(chatId, actorScope, result.tree.title, {
            access: result.tree.access,
            projectBound: result.tree.projectName !== undefined,
            projectId: result.tree.projectId,
            projectName: result.tree.projectName,
          });
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [actorScope, chatId, chatTitleRefreshVersion, client, setChatTitle]);

  useEffect(() => {
    if (!chatId || loading || !tree) return;
    const messageId = consumeChatSearchHighlight(chatId);
    if (!messageId) return;
    const timer = window.setTimeout(() => {
      const target = document.querySelector<HTMLElement>(
        `[data-message-id="${CSS.escape(messageId)}"]`,
      );
      if (!target) return;
      const reducedMotion = window.matchMedia(
        '(prefers-reduced-motion: reduce)',
      ).matches;
      target.scrollIntoView({
        behavior: reducedMotion ? 'auto' : 'smooth',
        block: 'center',
      });
      target.dataset.searchHighlight = 'true';
      target.classList.add(
        'outline',
        'outline-2',
        'outline-ring',
        'rounded-lg',
      );
      window.setTimeout(() => {
        delete target.dataset.searchHighlight;
        target.classList.remove(
          'outline',
          'outline-2',
          'outline-ring',
          'rounded-lg',
        );
      }, 2_000);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [chatId, loading, tree]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = text.trim();
    if (
      !value ||
      bytes > MAX_PROMPT_BYTES ||
      sending ||
      composerUploads.hasPreparing ||
      quotaUx?.kind === 'blocked'
    )
      return;
    setSending(true);
    setSendError(false);
    try {
      if (!chatId) {
        const pending = pendingCreateIdentity.current;
        const identity =
          pending?.text === value &&
          pending.effort === effort &&
          pending.documentVersionId === selectedDocument?.versionId &&
          pending.workflowId === selectedWorkflow?.id &&
          JSON.stringify(pending.skillKeys ?? []) ===
            JSON.stringify(selectedSkills.map((skill) => skill.key))
            ? pending
            : {
                chatId: crypto.randomUUID(),
                userMessageId: crypto.randomUUID(),
                requestId: crypto.randomUUID(),
                text: value,
                effort,
                ...(selectedDocument
                  ? { documentVersionId: selectedDocument.versionId }
                  : {}),
                ...(selectedWorkflow
                  ? { workflowId: selectedWorkflow.id }
                  : {}),
                ...(selectedSkills.length > 0
                  ? { skillKeys: selectedSkills.map((skill) => skill.key) }
                  : {}),
                ...(bootTabularReviewId
                  ? { tabularReviewId: bootTabularReviewId }
                  : {}),
              };
        pendingCreateIdentity.current = identity;
        const result = await client.create({
          chatId: identity.chatId,
          userMessageId: identity.userMessageId,
          requestId: identity.requestId,
          text: value,
          effort,
          ...(selectedDocument
            ? { documentVersionIds: [selectedDocument.versionId] }
            : {}),
          ...(composerUploads.references.length > 0
            ? { documentUploads: composerUploads.references }
            : {}),
          ...(selectedWorkflow ? { workflowId: selectedWorkflow.id } : {}),
          ...(selectedSkills.length > 0
            ? { skillKeys: selectedSkills.map((skill) => skill.key) }
            : {}),
          ...(bootTabularReviewId
            ? { tabularReviewId: bootTabularReviewId }
            : {}),
        });
        if (result.quotaAdmission) emitQuotaWarning(result.quotaAdmission);
        if (pendingCreateIdentity.current === identity)
          pendingCreateIdentity.current = null;
        void queryClient.invalidateQueries({
          queryKey: chatListQueryKey({ orgId, userId }),
        });
        setText('');
        setEffort('high');
        setSelectedDocument(null);
        composerUploads.clear();
        setSelectedWorkflow(null);
        setSelectedSkills([]);
        const path = `/chats/${result.chatId}`;
        if (onNavigate) onNavigate(path);
        else router.push(path);
      }
    } catch (error) {
      if (error instanceof QuotaExceededClientError) emitQuotaBlocked();
      setSendError(true);
    } finally {
      setSending(false);
    }
  }

  if (chatId && loading)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="mx-auto w-full max-w-[880px] flex-1 px-6 pt-6 max-md:px-4 max-md:pt-4">
          <ChatSkeleton />
        </div>
        <div className={composerClasses.wrapper}>
          <div
            data-slot="aui_thread-fade"
            aria-hidden="true"
            className="from-background pointer-events-none absolute inset-x-0 -top-10 h-10 bg-linear-to-t to-transparent"
          />
          <div data-slot="aui_composer-shell" className={composerClasses.shell}>
            <Textarea
              aria-label="Message input"
              placeholder="Ask Lexon about a contract, a regulation, or a case..."
              disabled
              rows={1}
              className={cn(
                composerClasses.input,
                'cursor-not-allowed border-0 shadow-none focus-visible:ring-0 disabled:bg-transparent disabled:opacity-100 dark:disabled:bg-transparent',
              )}
            />
            <div className={cn(composerClasses.toolbar)}>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled
                className={cn(
                  composerClasses.deepThinking,
                  'disabled:opacity-100',
                )}
                aria-label="Deep thinking"
                aria-pressed={false}
              >
                <BrainIcon aria-hidden="true" /> Deep thinking
              </Button>
              <Button
                type="button"
                disabled
                size="icon"
                className={composerClasses.send}
                aria-label={sendLabel('loading')}
              >
                <ArrowUpIcon />
              </Button>
            </div>
          </div>
          <ComposerReason reason="loading" />
        </div>
      </div>
    );
  if (chatId && notFound) return <WorkspaceNotFound />;
  if (chatId && loadError)
    return (
      <p role="alert" className="p-6">
        This conversation could not be opened.
      </p>
    );
  if (chatId && tree)
    return (
      <ChatRuntime
        {...(selectedDocument
          ? { documentVersionIds: [selectedDocument.versionId] }
          : {})}
        {...(composerUploads.references.length > 0
          ? { documentUploads: composerUploads.references }
          : {})}
        onDocumentUploadsSent={composerUploads.markSent}
        {...(selectedWorkflow ? { workflowId: selectedWorkflow.id } : {})}
        {...(selectedSkills.length > 0
          ? { skillKeys: selectedSkills.map((skill) => skill.key) }
          : {})}
        actorScope={actorScope}
        chatId={chatId}
        tree={tree}
        onTreeRefresh={refreshActiveTree}
        treeEtag={treeEtag}
        onTreeUpdate={updateCanonicalTree}
        effort={effort}
        onRunId={(runId) => {
          if (runId) setEffort('high');
        }}
        onStreamState={(state) => setReconnecting(state === 'reconnecting')}
      >
        <Thread
          displayName={displayName}
          selectedDocument={selectedDocument}
          onSelectedDocumentChange={setSelectedDocument}
          composerUploads={composerUploads}
          uploadDisabledReason={uploadDisabledReason}
          selectedWorkflow={selectedWorkflow}
          onSelectedWorkflowChange={setSelectedWorkflow}
          selectedSkills={selectedSkills}
          onSelectedSkillsChange={setSelectedSkills}
          effort={effort}
          reconnecting={reconnecting}
          quotaOrganizationName={identity?.organization.name}
          onEffortChange={setEffort}
          onFeedback={async (messageId, rating) => {
            try {
              await client.setFeedback(chatId, messageId, { rating });
              toast.success('Thanks for your feedback.');
            } catch {
              toast.error('Feedback could not be saved.');
              throw new Error('Feedback could not be saved.');
            }
          }}
        />
      </ChatRuntime>
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-[22px] pb-20 max-md:pb-[79px]">
      <ChatGreeting displayName={displayName} />
      <form onSubmit={submit} className={composerClasses.wrapper}>
        <QuotaNotice
          state={quotaUx}
          organizationName={identity?.organization.name}
        />
        <div
          data-slot="aui_composer-shell"
          className={cn(composerClasses.shell, 'relative')}
        >
          <ComposerUploadChips
            entries={composerUploads.entries}
            onRemove={composerUploads.remove}
          />
          {selectedDocument ? (
            <ComposerDocumentChip
              name={selectedDocument.name}
              onRemove={() => setSelectedDocument(null)}
            />
          ) : null}
          {selectedSkills.map((skill) => (
            <ComposerSkillChip
              key={skill.key}
              name={skill.name}
              scope={skill.scope}
              onRemove={() =>
                setSelectedSkills((current) =>
                  current.filter((item) => item.key !== skill.key),
                )
              }
            />
          ))}
          {selectedWorkflow ? (
            <ComposerWorkflowChip
              title={selectedWorkflow.title}
              scope={selectedWorkflow.scope}
              onRemove={() => setSelectedWorkflow(null)}
            />
          ) : null}
          <PlaceholderHighlightTextarea
            ref={textareaRef}
            aria-label="Message input"
            placeholder={
              quotaUx?.kind === 'blocked'
                ? 'New AI runs are blocked by the organization budget'
                : 'Ask Lexon about a contract, a regulation, or a case...'
            }
            value={text}
            onChange={(event) => setText(event.target.value)}
            {...(slashOpen
              ? {
                  role: 'combobox',
                  'aria-expanded': true,
                  'aria-controls': slashListboxId,
                  'aria-activedescendant':
                    slashRows.length > 0
                      ? `${slashListboxId}-option-${slashActive}`
                      : undefined,
                }
              : {})}
            onKeyDown={(event) => {
              // S8 menu keys intercept before the submit binding: arrows move
              // the active option stopping at ends, Enter/Tab commit, Escape
              // dismisses until the token changes.
              if (slashOpen && slashRows.length > 0) {
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  setSlashActive((i) => Math.min(i + 1, slashRows.length - 1));
                  return;
                }
                if (event.key === 'ArrowUp') {
                  event.preventDefault();
                  setSlashActive((i) => Math.max(i - 1, 0));
                  return;
                }
                if (event.key === 'Enter' || event.key === 'Tab') {
                  event.preventDefault();
                  const row = slashRows[slashActive] ?? slashRows[0];
                  if (row)
                    commitWorkflow({
                      id: row.id,
                      title: row.title,
                      scope: row.scope,
                      slug: row.slug,
                    });
                  return;
                }
              }
              if (slashOpen && event.key === 'Escape') {
                event.preventDefault();
                setSlashDismissed(true);
                return;
              }
              if (
                event.key === 'Enter' &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
            rows={1}
            disabled={quotaUx?.kind === 'blocked'}
            className={cn(
              composerClasses.input,
              'border-0 shadow-none focus-visible:ring-0',
            )}
          />
          <div className={cn(composerClasses.toolbar)}>
            <div className="flex min-w-0 flex-nowrap items-center gap-3">
              <ComposerDocumentPicker
                selectedDocument={selectedDocument}
                onChange={setSelectedDocument}
                disabled={sending}
                onUploadFiles={composerUploads.addFiles}
                {...(uploadDisabledReason ? { uploadDisabledReason } : {})}
              />
              <ComposerWorkflowPicker
                selectedWorkflow={selectedWorkflow}
                onChange={setSelectedWorkflow}
                disabled={sending}
              />
              <ComposerSkillPicker
                selectedSkills={selectedSkills}
                onChange={setSelectedSkills}
                disabled={sending}
              />
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className={cn(
                        composerClasses.deepThinking,
                        effort === 'max' && composerClasses.deepThinkingPressed,
                      )}
                      aria-label="Deep thinking"
                      aria-pressed={effort === 'max'}
                      onClick={() =>
                        setEffort(effort === 'max' ? 'high' : 'max')
                      }
                    />
                  }
                >
                  <BrainIcon aria-hidden="true" /> Deep thinking
                </TooltipTrigger>
                <TooltipContent side="bottom" align="start" sideOffset={8}>
                  Takes longer and uses more of your budget
                </TooltipContent>
              </Tooltip>
              {bytes >= MAX_PROMPT_BYTES - 512 && bytes <= MAX_PROMPT_BYTES ? (
                <span className="text-muted-foreground shrink-0 whitespace-nowrap text-xs">
                  {MAX_PROMPT_BYTES - bytes} bytes left
                </span>
              ) : null}
            </div>
            <TooltipIconButton
              tooltip="Send message"
              type="submit"
              disabled={
                !text.trim() ||
                bytes > MAX_PROMPT_BYTES ||
                sending ||
                composerUploads.hasPreparing ||
                quotaUx?.kind === 'blocked'
              }
              variant="default"
              size="icon"
              className={composerClasses.send}
              aria-label={
                quotaUx?.kind === 'blocked'
                  ? 'Send unavailable: organization quota exceeded'
                  : 'Send message'
              }
            >
              <ArrowUpIcon />
            </TooltipIconButton>
          </div>
          {slashOpen ? (
            <WorkflowSlashMenu
              rows={slashRows}
              activeIndex={slashActive}
              listboxId={slashListboxId}
              onSelect={(row) =>
                commitWorkflow({
                  id: row.id,
                  title: row.title,
                  scope: row.scope,
                  slug: row.slug,
                })
              }
            />
          ) : null}
        </div>
        <p className={cn(composerClasses.disclaimer, 'leading-4')}>
          {quotaUx?.kind === 'blocked'
            ? 'In-flight runs always finish; only new run admission is blocked.'
            : 'Lexon can make mistakes. Verify important legal information.'}
        </p>
        {bytes > MAX_PROMPT_BYTES ? (
          <p role="alert" className="text-destructive mt-2 text-sm">
            Messages can be up to 16,384 bytes.
          </p>
        ) : null}
        {sendError ? (
          <p role="alert" className="text-destructive mt-2 text-sm">
            Your message could not be sent. Please try again.
          </p>
        ) : null}
      </form>
      <div className="mt-3.5 w-full max-w-[880px] max-md:mt-[13px]">
        <QuickActionsPills
          textareaRef={textareaRef}
          value={text}
          onValueChange={setText}
          onAttachWorkflow={setSelectedWorkflow}
          disabled={sending}
          onManage={() => setManagingQuickActions(true)}
        />
        <QuickActionsManageDialog
          open={managingQuickActions}
          onOpenChange={setManagingQuickActions}
        />
      </div>
    </div>
  );
}
