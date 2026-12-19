'use client';

import { TooltipIconButton } from '@/components/assistant-ui/elements/tooltip-icon-button';
import { ChatSkeleton } from '@/components/chat/chat-skeleton';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  AnswerDimmedContext,
  HideAnswerPulseContext,
  MarkdownText,
} from '@/components/chat/markdown-text';
import { CitationPinProvider } from '@/components/chat/citation-markdown';
import {
  PersistedReasoning,
  showsThinkingLabel,
  type AnswerStatus,
} from '@/components/chat/chat-reasoning';
import { ChatGreeting } from '@/components/chat/chat-greeting';
import { ChatOperationPanel } from '@/components/chat/chat-operation-panel';
import { ChatToolRow } from '@/components/chat/chat-tool-row';
import { ChatSearchActivityRow } from '@/components/chat/search-activity';
import { DocumentWaitActivityRow } from '@/components/chat/document-wait-activity';
import { WebSearchActivityRow } from '@/components/chat/web-search-activity';
import { WebReadActivityRow } from '@/components/chat/web-read-activity';
import { SkillActivityRow } from '@/components/chat/skill-activity';
import {
  mergeSubagentActivities,
  SubagentActivityGroup,
  type SubagentActivityData,
} from '@/components/chat/subagent-activity';
import {
  ChatComposerCancel,
  useChatAccess,
  useChatActiveRun,
  useChatAwaiting,
  type ChatAccessView,
} from '@/components/chat/chat-runtime';
import {
  BottomSentinel,
  ScrollOnNewRun,
  ScrollToLatest,
} from '@/components/chat/thread-scroll';
import { CopyAction } from '@/components/chat/copy-action';
import {
  ComposerReason,
  sendLabel,
  type ComposerReasonKind,
} from '@/components/chat/composer-reason';
import { composerClasses } from '@/components/chat/composer-styles';
import { MAX_PROMPT_BYTES, promptByteLength } from '@/lib/chat-limits';
import { cn } from '@/lib/utils';
import {
  AuiIf,
  ComposerPrimitive,
  ActionBarPrimitive,
  BranchPickerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  type AssistantState,
  type DataMessagePartProps,
  useAui,
  useAuiState,
} from '@assistant-ui/react';
import {
  ArrowUpIcon,
  Brain as BrainIcon,
  CircleAlertIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Lock as LockIcon,
  PenIcon,
  RefreshCwIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
  WifiIcon,
  Columns3Icon,
} from 'lucide-react';
import { useEditFocusRestore } from './use-edit-focus-restore';
import {
  ComposerDocumentChip,
  ComposerDocumentPicker,
} from '@/components/chat/composer-document';
import {
  ComposerUploadChips,
  type ComposerUploadsState,
} from '@/components/chat/composer-upload';
import {
  ComposerWorkflowChip,
  ComposerWorkflowPicker,
  WorkflowSlashMenu,
  useWorkflowOptions,
  type ComposerWorkflowSelection,
} from '@/components/chat/composer-workflow';
import {
  ComposerSkillChip,
  ComposerSkillPicker,
  type ComposerSkillSelection,
} from '@/components/chat/composer-skill';
import { rankWorkflows, slashQuery } from '@/lib/workflow-menu';
import { QuotaNotice, useQuotaUxState } from '@/lib/quota-events';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FC,
  type FormEvent,
  type KeyboardEvent,
} from 'react';

const EditFocusContext = createContext<{
  readonly target: {
    sourceId: string;
    parentId: string | null;
    waitForReplacement: boolean;
  } | null;
  readonly setTarget: (
    target: {
      sourceId: string;
      parentId: string | null;
      waitForReplacement: boolean;
    } | null,
  ) => void;
  readonly editingId: string | null;
  readonly setEditingId: (id: string | null) => void;
}>({
  target: null,
  setTarget: () => {},
  editingId: null,
  setEditingId: () => {},
});

export type ThreadProps = {
  displayName: string;
  effort?: 'high' | 'max';
  onEffortChange?: ((effort: 'high' | 'max') => void) | undefined;
  composerUploads?: ComposerUploadsState | undefined;
  uploadDisabledReason?: string | undefined;
  selectedDocument?: { versionId: string; name: string } | null | undefined;
  onSelectedDocumentChange?:
    | ((document: { versionId: string; name: string } | null) => void)
    | undefined;
  selectedWorkflow?: ComposerWorkflowSelection | null | undefined;
  onSelectedWorkflowChange?:
    ((workflow: ComposerWorkflowSelection | null) => void) | undefined;
  selectedSkills?: readonly ComposerSkillSelection[] | undefined;
  onSelectedSkillsChange?:
    ((skills: ComposerSkillSelection[]) => void) | undefined;
  onFeedback?:
    | ((messageId: string, rating: 'good' | 'bad') => Promise<void> | void)
    | undefined;
  reconnecting?: boolean | undefined;
  quotaOrganizationName?: string | undefined;
};

const SearchActivityPart: FC<
  DataMessagePartProps<import('@lexon/contracts').ChatSearchActivityData>
> = ({ data }) => <ChatSearchActivityRow activity={data} />;

const DocumentWaitPart: FC<
  DataMessagePartProps<import('@lexon/contracts').DocumentWaitActivityData>
> = ({ data }) => <DocumentWaitActivityRow activity={data} />;

const WebSearchPart: FC<
  DataMessagePartProps<import('@lexon/contracts').WebSearchActivityData>
> = ({ data }) => <WebSearchActivityRow activity={data} />;

const WebReadPart: FC<
  DataMessagePartProps<import('@lexon/contracts').WebReadActivityData>
> = ({ data }) => <WebReadActivityRow activity={data} />;

/** r29 subagent rows are one group per assistant turn. Live projections repeat
 * a delegation id as progress advances; the first occurrence renders the merged
 * group and later occurrences render nothing. */
const SubagentPart: FC<DataMessagePartProps<SubagentActivityData>> = ({
  data,
}) => {
  const parts = useAuiState((state) => state.message?.parts) as
    readonly { type: string; name?: string; data?: unknown }[] | undefined;
  const activities = useMemo(
    () => mergeSubagentActivities(parts ?? []),
    [parts],
  );
  if (activities[0]?.delegationId !== data.delegationId) return null;
  return <SubagentActivityGroup activities={activities} />;
};

/**
 * S9 compact applied-workflow indicator: one row per assistant turn reading
 * "Workflow applied: <first title>" with a "+n" suffix when several
 * applications landed (explicit attach plus tool reads). The row renders on
 * the first workflow-applied part only; the rest render nothing.
 */
const WorkflowAppliedPart: FC<
  DataMessagePartProps<import('@lexon/contracts').ChatWorkflowAppliedData>
> = ({ data }) => {
  // Select the parts array itself — a reference stable across renders — and
  // derive the aggregate in useMemo. An object-literal selector result is a
  // fresh snapshot every render and loops the subscription (React #185).
  const parts = useAuiState((state) => state.message?.parts) as
    readonly { type: string; data?: unknown }[] | undefined;
  const aggregate = useMemo(() => {
    // The runtime's message state types do not propagate the augmented data
    // part union (chat-stream.ts ChatDataParts), so read structurally here.
    // Runtime state carries normalized thread parts — { type: 'data',
    // name: 'workflow-applied' } — not the AI SDK wire format whose type
    // embeds the name. Matching the wire type here is why the indicator
    // never rendered anywhere.
    const applied = (parts ?? []).filter(
      (part) =>
        part.type === 'data' &&
        (part as { name?: string }).name === 'workflow-applied',
    );
    const first = applied[0]?.data as
      import('@lexon/contracts').ChatWorkflowAppliedData | undefined;
    return {
      count: applied.length,
      isFirst:
        first !== undefined &&
        first.workflowId === data.workflowId &&
        first.operationId === data.operationId &&
        first.source === data.source,
      firstTitle: first?.title ?? data.title,
    };
  }, [parts, data]);
  if (!aggregate.isFirst) return null;
  return (
    <div
      data-wf-applied
      className="text-muted-foreground flex items-center gap-1.5 pt-1.5 pb-0.5 text-[12.5px]"
    >
      <Columns3Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span>
        Workflow applied: <b className="font-medium">{aggregate.firstTitle}</b>
        {aggregate.count > 1 ? ` +${aggregate.count - 1}` : ''}
      </span>
    </div>
  );
};

const SkillLoadPart: FC<
  DataMessagePartProps<import('@lexon/contracts').SkillLoadActivityData>
> = ({ data }) => <SkillActivityRow data={data} reference={false} />;

const SkillReferencePart: FC<
  DataMessagePartProps<import('@lexon/contracts').SkillReferenceActivityData>
> = ({ data }) => <SkillActivityRow data={data} reference />;

// Citation data parts carry positions into the text part; MarkdownText reads
// them from message state and injects the pills inline, so the data part itself
// has no standalone visual representation.
const CitationPart: FC<
  DataMessagePartProps<import('@lexon/contracts').ChatCitationData>
> = () => null;

// B-22: a stable Parts components map — a fresh object per render would hand
// each part new component identities and remount the message content.
const messagePartComponents = {
  Text: MarkdownText,
  Reasoning: () => null,
  tools: { Fallback: ChatToolRow },
  data: {
    by_name: {
      citation: CitationPart,
      'document-wait': DocumentWaitPart,
      'search-activity': SearchActivityPart,
      'web-search': WebSearchPart,
      'web-read': WebReadPart,
      'skill-load': SkillLoadPart,
      'skill-reference': SkillReferencePart,
      'workflow-applied': WorkflowAppliedPart,
      subagent: SubagentPart,
    },
  },
};

const preventFileDrop = (event: DragEvent<HTMLFormElement>) => {
  if (event.dataTransfer.files.length === 0) return;
  event.preventDefault();
  event.stopPropagation();
};

const preventFilePaste = (event: ClipboardEvent<HTMLFormElement>) => {
  const hasFiles =
    event.clipboardData.files.length > 0 ||
    Array.from(event.clipboardData.items).some((item) => item.kind === 'file');
  if (!hasFiles) return;
  event.preventDefault();
  event.stopPropagation();
};

const isNewChatView = (state: AssistantState) =>
  state.thread.messages.length === 0 &&
  (!state.thread.isLoading || state.threads.isLoading);

const isHistoryLoadingView = (state: AssistantState) =>
  state.thread.messages.length === 0 &&
  state.thread.isLoading &&
  !state.thread.isDisabled &&
  !state.threads.isLoading;

export const Thread: FC<ThreadProps> = ({
  displayName,
  composerUploads,
  uploadDisabledReason,
  selectedDocument,
  onSelectedDocumentChange,
  selectedWorkflow,
  onSelectedWorkflowChange,
  selectedSkills,
  onSelectedSkillsChange,
  effort = 'high',
  onEffortChange,
  onFeedback,
  reconnecting = false,
  quotaOrganizationName,
}) => {
  const isEmpty = useAuiState(isNewChatView);
  const access = useChatAccess();
  const [editFocusTarget, setEditFocusTarget] = useState<{
    sourceId: string;
    parentId: string | null;
    waitForReplacement: boolean;
  } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const editFocus = useMemo(
    () => ({
      target: editFocusTarget,
      setTarget: setEditFocusTarget,
      editingId,
      setEditingId,
    }),
    [editFocusTarget, editingId],
  );

  return (
    <EditFocusContext.Provider value={editFocus}>
      <ThreadPrimitive.Root
        className="aui-root aui-thread-root bg-background @container relative flex min-h-0 min-w-0 flex-1 flex-col"
        style={{
          ['--thread-max-width' as string]: '880px',
          ['--composer-radius' as string]: '20px',
        }}
      >
        <ThreadPrimitive.Viewport
          turnAnchor="top"
          scrollToBottomOnInitialize={false}
          scrollToBottomOnThreadSwitch={false}
          scrollToBottomOnRunStart={false}
          autoScroll={false}
          data-slot="aui_thread-viewport"
          className="relative flex min-h-0 flex-1 flex-col overflow-x-auto overflow-y-scroll scroll-smooth"
        >
          <div
            className={cn(
              'mx-auto flex min-h-0 w-full max-w-(--thread-max-width) flex-1 flex-col px-6 pt-6 max-md:px-4 max-md:pt-4',
              isEmpty && 'justify-center',
            )}
          >
            <AuiIf condition={isNewChatView}>
              <ThreadWelcome displayName={displayName} />
            </AuiIf>
            <AuiIf condition={isHistoryLoadingView}>
              <ThreadHistorySkeleton />
            </AuiIf>
            <div
              data-slot="aui_message-group"
              className="flex flex-col gap-8 empty:hidden max-md:gap-[22px]"
            >
              <CitationPinProvider>
                <ThreadPrimitive.Messages>
                  {() => (
                    <ThreadMessage
                      onFeedback={onFeedback}
                      reconnecting={reconnecting}
                    />
                  )}
                </ThreadPrimitive.Messages>
              </CitationPinProvider>
            </div>
            {reconnecting ? (
              <p
                role="status"
                aria-live="polite"
                className="text-muted-foreground mt-4 flex items-center gap-2 text-base leading-[1.6] max-md:text-[15px]"
              >
                <WifiIcon className="size-[18px]" aria-hidden="true" />
                Connection lost. Reconnecting…
              </p>
            ) : null}
            <RunAnnouncer />
            {access.access === 'reader' ? (
              <OpenAtAnswerActions />
            ) : (
              <OpenAtLastUserMessage />
            )}
            <ScrollOnNewRun />
            {isEmpty ? null : (
              <div aria-hidden="true" className="h-10 shrink-0 max-md:h-0" />
            )}

            <BottomSentinel />
            {access.access !== 'reader' ? (
              <ThreadPrimitive.ViewportFooter
                className={cn(
                  'aui-thread-viewport-footer bg-background relative flex flex-col overflow-visible pb-3.5 max-md:-mx-0.5 max-md:pt-2.5 max-md:pb-3',
                  !isEmpty &&
                    'sticky bottom-0 mt-auto rounded-t-(--composer-radius)',
                )}
              >
                <div
                  data-slot="aui_thread-fade"
                  aria-hidden="true"
                  className="from-background pointer-events-none absolute inset-x-0 -top-10 h-10 bg-linear-to-t to-transparent"
                />
                <Composer
                  effort={effort}
                  onEffortChange={onEffortChange}
                  composerUploads={composerUploads}
                  uploadDisabledReason={uploadDisabledReason}
                  selectedDocument={selectedDocument}
                  onSelectedDocumentChange={onSelectedDocumentChange}
                  selectedWorkflow={selectedWorkflow}
                  onSelectedWorkflowChange={onSelectedWorkflowChange}
                  selectedSkills={selectedSkills}
                  onSelectedSkillsChange={onSelectedSkillsChange}
                  quotaOrganizationName={quotaOrganizationName}
                />
              </ThreadPrimitive.ViewportFooter>
            ) : null}
          </div>
        </ThreadPrimitive.Viewport>
        {access.access === 'reader' ? (
          <div
            data-slot="aui_thread-readonly-footer"
            className="bg-background relative flex-none px-4 pt-2.5 pb-3 max-md:absolute max-md:inset-x-0 max-md:bottom-0 max-md:bg-transparent max-md:pt-2.5 max-md:pb-3"
          >
            <div
              data-slot="aui_thread-fade"
              aria-hidden="true"
              className="from-background pointer-events-none absolute inset-x-0 -top-10 h-10 bg-linear-to-t to-transparent"
            />
            <ReadOnlyBar view={access} />
          </div>
        ) : null}
      </ThreadPrimitive.Root>
    </EditFocusContext.Provider>
  );
};

/**
 * Opening a thread places its last user message at the top of the viewport:
 * not the top of the thread and not the end of the answer (it keeps the
 * thread's top padding above it). It runs once per
 * mounted thread, when its history first has messages, and never again, so
 * live streaming and the scroll-to-bottom button keep their own behavior. A
 * short tail cannot scroll that far; the viewport then rests at its end.
 */
const OpenAtLastUserMessage: FC = () => {
  const hasMessages = useAuiState((state) => state.thread.messages.length > 0);
  const placed = useRef(false);
  const marker = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!hasMessages || placed.current) return;
    const viewport = marker.current?.closest<HTMLElement>(
      '[data-slot="aui_thread-viewport"]',
    );
    if (!viewport) return;
    const users = viewport.querySelectorAll<HTMLElement>('[data-role="user"]');
    const target = users[users.length - 1];
    if (!target) return;
    placed.current = true;
    // The message rests under the thread's top padding, as it does when the
    // whole thread fits (LEX-DS-001 v3.1 §5.5), not flush with the viewport.
    const padding =
      Number.parseFloat(
        getComputedStyle(marker.current?.parentElement ?? viewport).paddingTop,
      ) || 0;
    const delta =
      target.getBoundingClientRect().top -
      viewport.getBoundingClientRect().top -
      padding;
    const previous = viewport.style.scrollBehavior;
    viewport.style.scrollBehavior = 'auto';
    viewport.scrollTop += delta;
    viewport.style.scrollBehavior = previous;
  }, [hasMessages]);
  return <span ref={marker} hidden />;
};

/**
 * Reader threads open so the last answer's action row clears the fold: on
 * narrow viewports the read-only band trims the bottom of the viewport, and
 * the Copy affordance must stay visible and clickable (F6 §10).
 */
const OpenAtAnswerActions: FC = () => {
  const hasMessages = useAuiState((state) => state.thread.messages.length > 0);
  const placed = useRef(false);
  const marker = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!hasMessages || placed.current) return;
    const viewport = marker.current?.closest<HTMLElement>(
      '[data-slot="aui_thread-viewport"]',
    );
    if (!viewport) return;
    const rows = viewport.querySelectorAll<HTMLElement>(
      '[data-role="assistant"] [data-slot="aui_message-actions"]',
    );
    const target = rows[rows.length - 1];
    if (!target) return;
    placed.current = true;
    const viewportBottom = viewport.getBoundingClientRect().bottom;
    const delta = target.getBoundingClientRect().bottom - viewportBottom + 12;
    if (delta <= 0) return;
    const previous = viewport.style.scrollBehavior;
    viewport.style.scrollBehavior = 'auto';
    viewport.scrollTop += delta;
    viewport.style.scrollBehavior = previous;
  }, [hasMessages]);
  return <span ref={marker} hidden />;
};

/**
 * The thread's single run announcer, mounted for the thread's lifetime. It
 * reads "Thinking" while a run is active and "Answer complete" once it ends,
 * and stays empty for a thread that only ever held completed answers.
 */
const RunAnnouncer: FC = () => {
  const active = useAuiState(
    (state) =>
      state.thread.isRunning ||
      state.thread.messages.some(
        (message) => message.status?.type === 'running',
      ),
  );
  const [text, setText] = useState('');
  const wasActive = useRef(false);
  useEffect(() => {
    if (active) setText('Thinking');
    else if (wasActive.current) setText('Answer complete');
    wasActive.current = active;
  }, [active]);
  return (
    <p
      data-slot="run-announcer"
      role="status"
      aria-live="polite"
      className="sr-only"
    >
      {text}
    </p>
  );
};

const ThreadHistorySkeleton: FC = () => (
  <ChatSkeleton className="animate-in fade-in fill-mode-both [animation-delay:150ms] [animation-duration:200ms]" />
);

const ThreadMessage: FC<Pick<ThreadProps, 'onFeedback' | 'reconnecting'>> = ({
  onFeedback,
  reconnecting = false,
}) => {
  const serverActive = useChatActiveRun();
  const role = useAuiState((state) => state.message.role);
  const messageId = useAuiState((state) => state.message.id);
  const branched = useAuiState((state) => state.message.branchCount > 1);
  const summary = useAuiState(
    (state) =>
      state.message.parts.find((part) => part.type === 'reasoning')?.text ??
      null,
  );
  const durationMs = useAuiState((state) => {
    const metadata = state.message.metadata as { custom?: unknown } | undefined;
    const custom = metadata?.custom;
    const value =
      custom && typeof custom === 'object'
        ? (custom as { reasoningDurationMs?: unknown }).reasoningDurationMs
        : undefined;
    return typeof value === 'number' ? value : null;
  });
  const running = useAuiState(
    (state) => state.message.status?.type === 'running',
  );
  const assistantStatus = useAuiState((state) => state.message.status);
  const editing = useAuiState((state) => state.message.composer.isEditing);
  const isLast = useAuiState((state) => state.message.isLast);
  const messagePosition = useAuiState((state) =>
    state.thread.messages.findIndex((message) => message.id === messageId),
  );
  const parentId = useAuiState((state) => state.message.parentId);
  const threadRunning = useAuiState((state) => state.thread.isRunning);
  const editFocus = useContext(EditFocusContext);
  const findEditButton = useCallback(
    () =>
      document.querySelector<HTMLButtonElement>(
        `[data-message-id="${messageId}"] [aria-label="Edit message"]`,
      ),
    [messageId],
  );
  const disarmEditFocus = useCallback(
    () => editFocus.setTarget(null),
    [editFocus],
  );
  useEditFocusRestore({
    armed: Boolean(
      !editing &&
      !threadRunning &&
      role === 'user' &&
      messagePosition >= 0 &&
      editFocus.target?.parentId === parentId &&
      editFocus.target.waitForReplacement !==
        (editFocus.target.sourceId === messageId),
    ),
    // The Edit button renders disabled while a run is active on the wire —
    // focusing it then is a silent no-op, so the armed target must wait for
    // serverActive to clear instead of firing once and dying.
    canFocus: !serverActive,
    findButton: findEditButton,
    disarm: disarmEditFocus,
  });
  const metadata = useAuiState((state) => {
    const custom = (state.message.metadata as { custom?: unknown } | undefined)
      ?.custom;
    return custom && typeof custom === 'object'
      ? (custom as {
          status?: unknown;
          feedback?: unknown;
          loadedFromServer?: unknown;
        })
      : undefined;
  });
  const loadedFromServer = metadata?.loadedFromServer === true;
  const answerText = useAuiState((state) =>
    state.message.parts
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join(''),
  );
  const answerStatus: AnswerStatus = running
    ? 'running'
    : metadata?.status === 'failed' ||
        (assistantStatus?.type === 'incomplete' &&
          assistantStatus.reason === 'error')
      ? 'failed'
      : metadata?.status === 'cancelled' ||
          (assistantStatus?.type === 'incomplete' &&
            assistantStatus.reason === 'cancelled')
        ? 'stopped'
        : 'complete';
  const announcement = useIncrementalAnnouncement(
    messageId,
    answerText,
    running,
    running && !loadedFromServer,
  );
  // Every answer after the message being edited is muted until saved.
  const editingPosition = useAuiState((state) =>
    editFocus.editingId === null
      ? -1
      : state.thread.messages.findIndex(
          (message) => message.id === editFocus.editingId,
        ),
  );
  const answerBusy = useAuiState(
    (state) =>
      state.thread.isRunning ||
      state.thread.messages.some(
        (message) => message.status?.type === 'running',
      ),
  );
  const access = useChatAccess();
  const reader = access.access === 'reader';
  if (editing)
    return <ThreadEditComposer messageId={messageId} parentId={parentId} />;
  // The answer under an open edit reads as dimmed through the muted text
  // color (it meets WCAG contrast), not opacity or inert: the answer stays
  // readable and operable for every user while the edit is open.
  const dimmed =
    role === 'assistant' &&
    editingPosition >= 0 &&
    messagePosition > editingPosition;
  return (
    <MessagePrimitive.Root
      data-slot={`aui_${role}-message-root`}
      data-role={role}
      data-message-id={messageId}
      className={cn(
        'group/turn wrap-break-word',
        role === 'user'
          ? 'ms-auto flex max-w-[80%] scroll-mt-6 flex-col items-end gap-1 max-md:max-w-[88%] max-md:scroll-mt-4'
          : 'flex flex-col gap-3',
        dimmed ? 'text-muted-foreground' : 'text-foreground',
      )}
    >
      {role === 'assistant' ? (
        <PersistedReasoning
          messageId={messageId}
          status={answerStatus}
          summary={summary}
          durationMs={durationMs}
          answerHasText={answerText.length > 0}
        />
      ) : null}
      <div
        className={cn(
          role === 'user'
            ? 'rounded-[20px] bg-(--lexon-user-bubble) px-[18px] py-3 text-base leading-[1.6] max-md:text-[15px] [&_p]:mb-0'
            : 'flex flex-col gap-3 text-base leading-[1.75] max-md:text-[15px]',
        )}
        aria-live="off"
      >
        <AnswerDimmedContext.Provider value={dimmed}>
          <HideAnswerPulseContext.Provider
            value={
              reconnecting ||
              showsThinkingLabel(
                answerStatus,
                summary,
                durationMs,
                answerText.length > 0,
              )
            }
          >
            <MessagePrimitive.Parts components={messagePartComponents} />
          </HideAnswerPulseContext.Provider>
        </AnswerDimmedContext.Provider>
      </div>
      {role === 'assistant' &&
      (metadata?.status === 'cancelled' ||
        (assistantStatus?.type === 'incomplete' &&
          assistantStatus.reason === 'cancelled')) ? (
        <p className="text-muted-foreground mt-1 text-base leading-[1.6] max-md:text-[15px]">
          You stopped this response.
        </p>
      ) : null}
      {role === 'assistant' && metadata?.status === 'failed' ? (
        <ResponseFailed disabled={serverActive} hideReload={reader} />
      ) : null}
      <MessagePrimitive.Error>
        {metadata?.status === 'failed' ? null : (
          <ResponseFailed disabled={serverActive} hideReload={reader} />
        )}
      </MessagePrimitive.Error>
      {role === 'assistant' && announcement.active ? (
        <p className="sr-only" aria-live="polite" aria-atomic="false">
          <span key={announcement.sequence}>{announcement.text}</span>
        </p>
      ) : null}
      {role === 'assistant' ? (
        reader ? (
          <CopyOnlyActions />
        ) : (
          <AssistantActions
            messageId={messageId}
            alwaysVisible={isLast || answerStatus === 'stopped'}
            feedback={
              metadata?.feedback === 'good' || metadata?.feedback === 'bad'
                ? metadata.feedback
                : null
            }
            onFeedback={onFeedback}
          />
        )
      ) : answerBusy || reconnecting ? null : (
        <div
          className={cn(
            '-mt-1 flex min-h-7 items-center gap-0.5 opacity-100 transition-opacity group-hover/turn:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100',
            !branched && 'md:opacity-0',
          )}
        >
          {/* Readers keep Copy (LEX-DS-001 §5.8 "Only Copy remains"); Edit
              and branching stay hidden. */}
          {reader ? (
            <UserReaderActions />
          ) : (
            <>
              <BranchPicker />
              <UserEditAction />
            </>
          )}
        </div>
      )}
    </MessagePrimitive.Root>
  );
};

const ResponseFailed: FC<{ disabled: boolean; hideReload?: boolean }> = ({
  disabled,
  hideReload = false,
}) => (
  <div
    role="alert"
    className="bg-muted border-border flex items-center gap-3 rounded-xl border py-2.5 pr-2.5 pl-3.5 text-[15px] leading-[1.75]"
  >
    <CircleAlertIcon
      className="text-muted-foreground size-[18px] shrink-0"
      aria-hidden="true"
    />
    <span className="flex-1">The response could not be completed.</span>
    {hideReload ? null : (
      <ActionBarPrimitive.Reload
        aria-label="Try again"
        disabled={disabled}
        render={<Button variant="outline" className="shrink-0" />}
      >
        <RefreshCwIcon className="size-3.5" aria-hidden="true" />
        Try again
      </ActionBarPrimitive.Reload>
    )}
  </div>
);

/**
 * F6 §10 reader chrome: assistant answers keep only the copy affordance —
 * branch, feedback, and reload are mutation-adjacent and stay owner-only.
 */
const CopyOnlyActions: FC = () => {
  const aui = useAui();
  return (
    <div
      data-slot="aui_message-actions"
      className="text-muted-foreground -mt-1 -ml-2 flex items-center gap-0.5"
    >
      <CopyAction
        first
        label="answer"
        getText={() => aui.message.getCopyText()}
        className={ACTION_BUTTON}
        copiedClassName={ACTION_ON}
      />
    </div>
  );
};

const announcementSegmentLength = 160;
const announcementSegmentIntervalMs = 500;

function announcementSegmentEnd(text: string, start: number) {
  const end = Math.min(start + announcementSegmentLength, text.length);
  if (end < text.length) {
    const previous = text.charCodeAt(end - 1);
    const next = text.charCodeAt(end);
    if (
      previous >= 0xd800 &&
      previous <= 0xdbff &&
      next >= 0xdc00 &&
      next <= 0xdfff
    )
      return end - 1;
  }
  return end;
}

type AnnouncementQueue = {
  messageId: string;
  cursor: number;
  latestText: string;
  running: boolean;
  sequence: number;
  timer: ReturnType<typeof setTimeout> | null;
};

type IncrementalAnnouncement = {
  messageId: string;
  text: string;
  sequence: number;
  active: boolean;
};

export function useIncrementalAnnouncement(
  messageId: string,
  text: string,
  running: boolean,
  initialTextIsNew = false,
): IncrementalAnnouncement {
  const queueRef = useRef<AnnouncementQueue | null>(null);
  if (queueRef.current?.messageId !== messageId) {
    queueRef.current = {
      messageId,
      cursor: initialTextIsNew ? 0 : text.length,
      latestText: text,
      running,
      sequence: 0,
      timer: null,
    };
  }
  const [announcement, setAnnouncement] = useState<IncrementalAnnouncement>(
    () => ({
      messageId,
      text: '',
      sequence: 0,
      active: running,
    }),
  );

  useEffect(() => {
    const queue = queueRef.current;
    if (!queue || queue.messageId !== messageId) return;
    const contentWasReplaced =
      text.length < queue.latestText.length ||
      !text.startsWith(queue.latestText);
    if (contentWasReplaced) {
      if (queue.timer !== null) clearTimeout(queue.timer);
      queue.timer = null;
      queue.cursor = 0;
      queue.sequence += 1;
      setAnnouncement({
        messageId,
        text: '',
        sequence: queue.sequence,
        active: running,
      });
    }
    queue.latestText = text;
    queue.running = running;

    const emitNext = () => {
      if (queueRef.current !== queue) return;
      queue.timer = null;
      if (queue.cursor < queue.latestText.length) {
        const end = announcementSegmentEnd(queue.latestText, queue.cursor);
        const segment = queue.latestText.slice(queue.cursor, end);
        queue.cursor += segment.length;
        queue.sequence += 1;
        setAnnouncement({
          messageId,
          text: segment,
          sequence: queue.sequence,
          active: true,
        });
        queue.timer = setTimeout(emitNext, announcementSegmentIntervalMs);
      } else if (!queue.running) {
        setAnnouncement({
          messageId,
          text: '',
          sequence: queue.sequence,
          active: false,
        });
      }
    };

    if (queue.timer === null) {
      if (queue.cursor < queue.latestText.length) {
        emitNext();
      } else {
        setAnnouncement((current) =>
          current.messageId === messageId && current.active === running
            ? current
            : {
                messageId,
                text: '',
                sequence: queue.sequence,
                active: running,
              },
        );
      }
    }
  }, [messageId, running, text]);

  useEffect(() => {
    const queue = queueRef.current;
    return () => {
      if (queue?.timer !== null && queue?.timer !== undefined)
        clearTimeout(queue.timer);
    };
  }, [messageId]);

  return announcement.messageId === messageId
    ? announcement
    : { messageId, text: '', sequence: 0, active: running };
}

const ThreadWelcome: FC<{ displayName: string }> = ({ displayName }) => (
  <div className="aui-thread-welcome-root mb-6 flex flex-col">
    <ChatGreeting
      displayName={displayName}
      className="aui-thread-welcome-message-inner fade-in slide-in-from-bottom-1 animate-in fill-mode-both duration-200"
    />
  </div>
);

const ACTION_BUTTON =
  'size-8 rounded-lg p-0 text-muted-foreground hover:bg-accent hover:text-foreground dark:hover:bg-accent';
const ACTION_ON =
  'text-(--lexon-red-text) hover:text-(--lexon-red-text) dark:hover:text-(--lexon-red-text)';

const AssistantActions: FC<{
  messageId: string;
  alwaysVisible: boolean;
  feedback: 'good' | 'bad' | null;
  onFeedback?: ThreadProps['onFeedback'];
}> = ({ messageId, alwaysVisible, feedback, onFeedback }) => {
  const serverActive = useChatActiveRun();
  const [rating, setRating] = useState<'good' | 'bad' | null>(feedback);
  useEffect(() => setRating(feedback), [feedback]);
  const aui = useAui();
  const branched = useAuiState((state) => state.message.branchCount > 1);
  const submitFeedback = (next: 'good' | 'bad') => {
    void Promise.resolve(onFeedback?.(messageId, next))
      .then(() => setRating(next))
      .catch(() => {});
  };
  return (
    <div
      data-slot="aui_message-actions"
      className={cn(
        'text-muted-foreground -mt-1 -ml-2 flex items-center gap-0.5 opacity-100 transition-opacity group-hover/turn:opacity-100 focus-within:opacity-100 empty:hidden [@media(hover:none)]:opacity-100',
        !alwaysVisible && !branched && 'md:opacity-0',
      )}
    >
      <BranchPicker />
      <ActionBarPrimitive.Root
        hideWhenRunning
        className="flex items-center gap-0.5"
      >
        <CopyAction
          first
          label="answer"
          getText={() => aui.message.getCopyText()}
          className={ACTION_BUTTON}
          copiedClassName={ACTION_ON}
        />
        <TooltipIconButton
          tooltip="Good response"
          side="top"
          sideOffset={6}
          type="button"
          aria-label="Good answer"
          aria-pressed={rating === 'good'}
          onClick={() => submitFeedback('good')}
          className={cn(ACTION_BUTTON, rating === 'good' && ACTION_ON)}
        >
          <ThumbsUpIcon className={cn(rating === 'good' && 'fill-current')} />
        </TooltipIconButton>
        <TooltipIconButton
          tooltip="Bad response"
          side="top"
          sideOffset={6}
          type="button"
          aria-label="Bad answer"
          aria-pressed={rating === 'bad'}
          onClick={() => submitFeedback('bad')}
          className={cn(ACTION_BUTTON, rating === 'bad' && ACTION_ON)}
        >
          <ThumbsDownIcon className={cn(rating === 'bad' && 'fill-current')} />
        </TooltipIconButton>
        <ActionBarPrimitive.Reload
          disabled={serverActive}
          render={
            <TooltipIconButton
              tooltip="Regenerate"
              side="top"
              sideOffset={6}
              className={ACTION_BUTTON}
              aria-label="Regenerate answer"
            />
          }
        >
          <RefreshCwIcon />
        </ActionBarPrimitive.Reload>
      </ActionBarPrimitive.Root>
    </div>
  );
};

const USER_ACTION =
  'text-muted-foreground hover:bg-accent hover:text-foreground flex size-7 items-center justify-center rounded-md [&_svg]:size-3.5';

// Copy and Edit are hidden while an answer is thinking, streaming, or
// reconnecting (prototype 14.6).
const UserEditAction: FC = () => {
  const serverActive = useChatActiveRun();
  const aui = useAui();
  return (
    <ActionBarPrimitive.Root
      hideWhenRunning
      className="flex items-center gap-0.5"
    >
      <CopyAction
        first
        label="message"
        getText={() => aui.message.getCopyText()}
        className={USER_ACTION}
        copiedClassName={ACTION_ON}
      />
      <ActionBarPrimitive.Edit
        className={USER_ACTION}
        aria-label="Edit message"
        disabled={serverActive}
      >
        <PenIcon />
      </ActionBarPrimitive.Edit>
    </ActionBarPrimitive.Root>
  );
};

// Reader user messages keep only Copy (LEX-DS-001 §5.8).
const UserReaderActions: FC = () => {
  const aui = useAui();
  return (
    <ActionBarPrimitive.Root
      hideWhenRunning
      className="flex items-center gap-0.5"
    >
      <CopyAction
        first
        label="message"
        getText={() => aui.message.getCopyText()}
        className={USER_ACTION}
        copiedClassName={ACTION_ON}
      />
    </ActionBarPrimitive.Root>
  );
};

const BranchPicker: FC<{ className?: string }> = ({ className }) => (
  <BranchPickerPrimitive.Root
    hideWhenSingleBranch
    className={cn(
      'text-muted-foreground inline-flex items-center gap-0.5 text-xs',
      className,
    )}
  >
    <BranchPickerPrimitive.Previous
      aria-label="Previous branch"
      className="hover:bg-accent hover:text-foreground flex size-7 items-center justify-center rounded-md disabled:opacity-40"
    >
      <ChevronLeftIcon className="size-3.5" />
    </BranchPickerPrimitive.Previous>
    <span>
      <BranchPickerPrimitive.Number /> / <BranchPickerPrimitive.Count />
    </span>
    <BranchPickerPrimitive.Next
      aria-label="Next branch"
      className="hover:bg-accent hover:text-foreground flex size-7 items-center justify-center rounded-md disabled:opacity-40"
    >
      <ChevronRightIcon className="size-3.5" />
    </BranchPickerPrimitive.Next>
  </BranchPickerPrimitive.Root>
);

const ThreadEditComposer: FC<{
  messageId: string;
  parentId: string | null;
}> = ({ messageId, parentId }) => {
  const serverActive = useChatActiveRun();
  const [tooLong, setTooLong] = useState(false);
  const editFocus = useContext(EditFocusContext);
  const { setEditingId } = editFocus;
  useEffect(() => {
    setEditingId(messageId);
    return () => setEditingId(null);
  }, [messageId, setEditingId]);
  const validateAndArmEdit = (event: { preventDefault: () => void }) => {
    if (serverActive) {
      event.preventDefault();
      return;
    }
    const input = document.querySelector<HTMLTextAreaElement>(
      '[aria-label="Edit message input"]',
    );
    const invalid = promptByteLength(input?.value ?? '') > MAX_PROMPT_BYTES;
    setTooLong(invalid);
    if (invalid) event.preventDefault();
    else
      editFocus.setTarget({
        sourceId: messageId,
        parentId,
        waitForReplacement: true,
      });
  };
  return (
    <ComposerPrimitive.Root
      data-slot="aui_user-edit-bubble"
      className="flex flex-col gap-2.5 self-stretch"
      onSubmit={validateAndArmEdit}
    >
      <div
        data-slot="aui_user-edit-box"
        className="border-ring bg-background ring-ring/18 rounded-2xl border px-4 py-3.5 ring-3"
      >
        <ComposerPrimitive.Input
          aria-label="Edit message input"
          autoFocus
          rows={2}
          addAttachmentOnPaste={false}
          submitMode="none"
          className="box-border block min-h-[52px] w-full resize-none bg-transparent p-0.5 text-base leading-[1.55] outline-none max-md:box-border max-md:min-h-[100px] max-md:text-[15px]"
        />
      </div>
      {tooLong ? (
        <p role="alert" className="text-destructive text-sm">
          Messages can be up to 16,384 bytes.
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        <ComposerPrimitive.Cancel
          render={
            <Button
              type="button"
              aria-label="Cancel edit"
              variant="outline"
              onClick={() =>
                editFocus.setTarget({
                  sourceId: messageId,
                  parentId,
                  waitForReplacement: false,
                })
              }
            >
              Cancel
            </Button>
          }
        />
        <ComposerPrimitive.Send
          render={
            <Button
              aria-label="Save"
              disabled={serverActive}
              onClick={validateAndArmEdit}
            >
              Save
            </Button>
          }
        />
      </div>
    </ComposerPrimitive.Root>
  );
};

/**
 * F6 §10 reader chrome: the read-only bar replaces the composer for shared /
 * project-chat viewers — the same footprint as the composer wrapper so the
 * viewport keeps its bottom padding.
 */
const ReadOnlyBar: FC<{ view: ChatAccessView }> = ({ view }) => {
  const label = view.projectName
    ? `${view.ownerName ?? 'The owner'}’s chat · read-only`
    : view.ownerName
      ? `Shared by ${view.ownerName} · read-only`
      : 'Shared chat · read-only';
  return (
    <div className="relative mx-auto w-full max-w-[880px] px-6 pb-3.5 max-md:px-3.5 max-md:pt-0 max-md:pb-0">
      <div
        data-slot="aui_readonly-bar"
        className="bg-muted text-muted-foreground flex items-center justify-center gap-2 rounded-2xl px-4 py-3.5 text-sm"
      >
        <LockIcon className="size-4 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </div>
    </div>
  );
};

const Composer: FC<
  Pick<
    ThreadProps,
    | 'effort'
    | 'onEffortChange'
    | 'composerUploads'
    | 'uploadDisabledReason'
    | 'selectedDocument'
    | 'onSelectedDocumentChange'
    | 'selectedWorkflow'
    | 'onSelectedWorkflowChange'
    | 'selectedSkills'
    | 'onSelectedSkillsChange'
    | 'quotaOrganizationName'
  >
> = ({
  effort = 'high',
  onEffortChange,
  composerUploads,
  uploadDisabledReason,
  selectedDocument,
  onSelectedDocumentChange,
  selectedWorkflow,
  onSelectedWorkflowChange,
  selectedSkills,
  onSelectedSkillsChange,
  quotaOrganizationName,
}) => {
  const aui = useAui();
  const quotaUx = useQuotaUxState();
  const serverActive = useChatActiveRun();
  const awaiting = useChatAwaiting();
  const paused = awaiting?.paused ?? false;
  // "Or reply in your own words…" is the question dock's hint only — an
  // approval dock keeps the default placeholder (prototype `docked(adock())`
  // passes none; only the question variants pass the own-words hint).
  const ownWordsHint =
    paused &&
    awaiting?.getOperation(awaiting.pendingOperationId)?.kind === 'question';
  const running =
    (useAuiState((state) => state.thread.isRunning) || serverActive) && !paused;
  const loading = useAuiState((state) => state.thread.isLoading);
  const composerText = useAuiState((state) => state.composer.text);
  // S8 slash menu in the thread composer — same contract as the new-chat
  // composer (chat-view.tsx); the composer text lives in the aui store here.
  const slash = slashQuery(composerText);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [slashActive, setSlashActive] = useState(0);
  const slashOpen = slash !== null && !slashDismissed;
  const { options: workflowOptions } = useWorkflowOptions(slashOpen);
  const slashRows = slashOpen
    ? rankWorkflows(workflowOptions ?? [], slash ?? '')
    : [];
  const slashListboxId = 'wf-slash-listbox-thread';
  const slashTokenRef = useRef<string | null>(null);
  if ((slash ?? null) !== slashTokenRef.current) {
    slashTokenRef.current = slash ?? null;
    if (slashActive !== 0) setSlashActive(0);
    if (slashDismissed) setSlashDismissed(false);
  }
  const commitWorkflow = (workflow: ComposerWorkflowSelection) => {
    onSelectedWorkflowChange?.(workflow);
    aui.composer.setText('');
    setSlashDismissed(false);
  };
  const slashKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!slashOpen) return false;
    if (slashRows.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSlashActive((i) => Math.min(i + 1, slashRows.length - 1));
        return true;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSlashActive((i) => Math.max(i - 1, 0));
        return true;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        event.stopPropagation();
        const row = slashRows[slashActive] ?? slashRows[0];
        if (row)
          commitWorkflow({
            id: row.id,
            title: row.title,
            scope: row.scope,
            slug: row.slug,
          });
        return true;
      }
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setSlashDismissed(true);
      return true;
    }
    return false;
  };
  const tooLong = promptByteLength(composerText) > MAX_PROMPT_BYTES;
  const [attempted, setAttempted] = useState(false);
  useEffect(() => {
    if (!running) setAttempted(false);
  }, [running]);
  const reason: ComposerReasonKind =
    quotaUx?.kind === 'blocked'
      ? 'quota-blocked'
      : loading
        ? 'loading'
        : running && attempted
          ? 'running-blocked'
          : null;
  const attemptWhileBusy = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key !== 'Enter' ||
      event.shiftKey ||
      event.nativeEvent.isComposing ||
      !composerText.trim()
    )
      return;
    if (running) setAttempted(true);
    if (running || loading) event.preventDefault();
  };
  const ignoreBlankPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const text = event.clipboardData.getData('text');
    if (text && !text.trim()) event.preventDefault();
  };
  const validatePrompt = (event: FormEvent<HTMLFormElement>) => {
    // A paused run stays send-capable — the server supersedes it (D7).
    if (
      quotaUx?.kind === 'blocked' ||
      (serverActive && !paused) ||
      loading ||
      composerUploads?.hasPreparing
    ) {
      event.preventDefault();
      return;
    }
    if (
      !composerText.trim() ||
      promptByteLength(composerText) > MAX_PROMPT_BYTES
    ) {
      event.preventDefault();
      return;
    }
    if (paused) {
      // While the paused run's stream stays open, thread.isRunning is true
      // and ComposerRoot's send callback is null, so the composed submit
      // handler would swallow this submit — drive the store-level send
      // directly instead (D7).
      event.preventDefault();
      void aui.composer.send();
    }
  };
  const attemptPausedEnter = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      !paused ||
      event.key !== 'Enter' ||
      event.shiftKey ||
      event.nativeEvent.isComposing
    )
      return;
    // ComposerInput's own keydown early-returns while thread.isRunning is
    // true (the paused run's stream is still open), so Enter never reaches
    // requestSubmit — submit through the paused path instead (D7). Runs in
    // the capture phase so the primitive's handler is bypassed entirely.
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.closest('form')?.requestSubmit();
  };
  return (
    <ComposerPrimitive.Root
      className="aui-composer-root relative flex w-full flex-col"
      onDrop={preventFileDrop}
      onDragOver={preventFileDrop}
      onPaste={preventFilePaste}
      onSubmit={validatePrompt}
    >
      <ScrollToLatest />
      <ChatOperationPanel />
      <QuotaNotice state={quotaUx} organizationName={quotaOrganizationName} />
      <div
        data-slot="aui_composer-shell"
        className={cn(composerClasses.shell, 'relative')}
      >
        {composerUploads ? (
          <ComposerUploadChips
            entries={composerUploads.entries}
            onRemove={composerUploads.remove}
          />
        ) : null}
        {selectedDocument ? (
          <ComposerDocumentChip
            name={selectedDocument.name}
            onRemove={() => onSelectedDocumentChange?.(null)}
          />
        ) : null}
        {(selectedSkills ?? []).map((skill) => (
          <ComposerSkillChip
            key={skill.key}
            name={skill.name}
            scope={skill.scope}
            onRemove={() =>
              onSelectedSkillsChange?.(
                (selectedSkills ?? []).filter((item) => item.key !== skill.key),
              )
            }
          />
        ))}
        {selectedWorkflow ? (
          <ComposerWorkflowChip
            title={selectedWorkflow.title}
            scope={selectedWorkflow.scope}
            onRemove={() => onSelectedWorkflowChange?.(null)}
          />
        ) : null}
        <ComposerPrimitive.Input
          placeholder={
            quotaUx?.kind === 'blocked'
              ? 'New AI runs are blocked by the organization budget'
              : ownWordsHint
                ? 'Or reply in your own words…'
                : running
                  ? 'Lexon is answering…'
                  : 'Ask Lexon about a contract, a regulation, or a case...'
          }
          className={cn(
            'aui-composer-input caret-primary',
            composerClasses.input,
          )}
          rows={1}
          addAttachmentOnPaste={false}
          submitMode="enter"
          enterKeyHint="send"
          aria-label="Message input"
          disabled={loading || quotaUx?.kind === 'blocked'}
          onKeyDown={(event) => {
            if (!slashKeyDown(event)) attemptWhileBusy(event);
          }}
          onKeyDownCapture={(event) => {
            if (!slashOpen) attemptPausedEnter(event);
          }}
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
          onPaste={ignoreBlankPaste}
        />
        <div
          className={cn(
            'aui-composer-action-wrapper relative',
            composerClasses.toolbar,
          )}
        >
          <ComposerDocumentPicker
            selectedDocument={selectedDocument ?? null}
            onChange={(document) => onSelectedDocumentChange?.(document)}
            {...(composerUploads
              ? { onUploadFiles: composerUploads.addFiles }
              : {})}
            {...(uploadDisabledReason ? { uploadDisabledReason } : {})}
          />
          <ComposerWorkflowPicker
            selectedWorkflow={selectedWorkflow ?? null}
            onChange={(workflow) => onSelectedWorkflowChange?.(workflow)}
          />
          <ComposerSkillPicker
            selectedSkills={selectedSkills ?? []}
            onChange={(skills) => onSelectedSkillsChange?.(skills)}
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
                    onEffortChange?.(effort === 'max' ? 'high' : 'max')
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
          {running ? (
            <ChatComposerCancel
              render={
                <Button
                  type="button"
                  variant="default"
                  size="icon"
                  className={cn(
                    'aui-composer-send [&_svg]:size-4',
                    composerClasses.stop,
                  )}
                  aria-label="Stop generating"
                >
                  <svg
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                    fill="currentColor"
                  >
                    <rect x="7" y="7" width="10" height="10" rx="1.5" />
                  </svg>
                </Button>
              }
            />
          ) : paused ? (
            // While paused the run's stream keeps thread.isRunning true, so
            // ComposerPrimitive.Send's callback is null — a plain submit
            // button routes through the paused path in validatePrompt (D7).
            <TooltipIconButton
              tooltip={sendLabel(loading ? 'loading' : null)}
              side="bottom"
              type="submit"
              disabled={
                loading ||
                tooLong ||
                !composerText.trim() ||
                quotaUx?.kind === 'blocked' ||
                composerUploads?.hasPreparing
              }
              variant="default"
              size="icon"
              className={cn('aui-composer-send', composerClasses.send)}
              aria-label={
                quotaUx?.kind === 'blocked'
                  ? 'Send unavailable: organization quota exceeded'
                  : sendLabel(loading ? 'loading' : null)
              }
            >
              <ArrowUpIcon className="aui-composer-send-icon" />
            </TooltipIconButton>
          ) : (
            <ComposerPrimitive.Send
              render={
                <TooltipIconButton
                  tooltip={sendLabel(loading ? 'loading' : null)}
                  side="bottom"
                  type="button"
                  disabled={
                    loading ||
                    tooLong ||
                    !composerText.trim() ||
                    quotaUx?.kind === 'blocked' ||
                    composerUploads?.hasPreparing
                  }
                  variant="default"
                  size="icon"
                  className={cn('aui-composer-send', composerClasses.send)}
                  aria-label={
                    quotaUx?.kind === 'blocked'
                      ? 'Send unavailable: organization quota exceeded'
                      : sendLabel(loading ? 'loading' : null)
                  }
                >
                  <ArrowUpIcon className="aui-composer-send-icon" />
                </TooltipIconButton>
              }
            />
          )}
        </div>
        {tooLong ? (
          <p role="alert" className="text-destructive px-2 text-sm">
            Messages can be up to 16,384 bytes.
          </p>
        ) : null}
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
      <ComposerReason reason={reason} />
    </ComposerPrimitive.Root>
  );
};
