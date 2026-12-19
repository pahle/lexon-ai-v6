'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { useChat } from '@ai-sdk/react';
import { useAISDKRuntime } from '@assistant-ui/ai-sdk';
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  bindExternalStoreMessage,
  fromThreadMessageLike,
  getExternalStoreMessages,
  useAuiState,
} from '@assistant-ui/react';
import type {
  AppendMessage,
  ExportedMessageRepository,
  ThreadMessage,
} from '@assistant-ui/react';
import type { CreateUIMessage, UIMessage } from 'ai';
import type {
  ChatAccess,
  ChatGetResult,
  ChatMessage,
  ChatOperationSnapshot,
  ChatTree,
  OperationDecisionInput,
  OperationDecisionResult,
  OperationStatus,
  ComposerDocumentUploadReference,
} from '@lexon/contracts';
import { Button } from '@/components/ui/button';
import { useTreePolling } from './use-tree-polling';
import { stopStuckStream } from './stop-with-budget';
import { createChatClient } from '@/lib/chat-client';
import { LexonChatTransport, type ChatUIMessage } from '@/lib/chat-transport';
import type { StreamOperationUpdate } from '@/lib/chat-stream';

const ChatStopContext = createContext<(() => Promise<void>) | null>(null);
const ChatActiveRunContext = createContext(false);

export function useChatActiveRun(): boolean {
  return useContext(ChatActiveRunContext);
}

/**
 * The merged wire/canonical view of one operation: every field optional but
 * the id — §9-capped frames keep the ids/hash core and the tree fetch fills
 * in the rest, while a decide response adds `decision`/`decidedAt`.
 */
export interface ChatOperationRecord {
  readonly operationId: string;
  readonly toolCallId?: string | undefined;
  readonly kind?: 'approval' | 'question' | undefined;
  readonly toolName?: string | undefined;
  readonly status?: OperationStatus | undefined;
  readonly approvalRequired?: boolean | undefined;
  readonly snapshotHash?: string | undefined;
  readonly expiresAt?: string | null | undefined;
  readonly decidedAt?: string | null | undefined;
  readonly decision?: string | null | undefined;
  readonly input?: Record<string, unknown> | undefined;
  readonly display?: Record<string, unknown> | undefined;
  readonly output?: unknown;
  readonly denied?: boolean | undefined;
}

/** Bound on the SDK stop that precedes the terminal reconcile. */
const STOP_BUDGET_MS = 2_000;

/**
 * Grace for the SDK to consume a finish frame still in flight before the
 * stop's abort runs — the abort would drop the frame.
 */
const STREAM_SETTLE_GRACE_MS = 1_000;

const DECIDED_STATUSES: ReadonlySet<OperationStatus> = new Set([
  'approved',
  'rejected',
  'answered',
  'dismissed',
  'expired',
  'completed',
  'failed',
  'outcome_unknown',
]);

export function isDecidedOperationStatus(
  status: OperationStatus | undefined,
): boolean {
  return status !== undefined && DECIDED_STATUSES.has(status);
}

export interface ChatAwaiting {
  /** The run is paused on a decision or question (or a pending tool part). */
  readonly paused: boolean;
  /** The paused run's id — the decide route's runId. */
  readonly runId: string | undefined;
  /** The operation id whose tool part waits for a decision, if any. */
  readonly pendingOperationId: string | undefined;
  /** Bumps when the operation store changes. */
  readonly version: number;
  getOperation(
    operationId: string | undefined,
  ): ChatOperationRecord | undefined;
  /**
   * §6.3 owner decision route: posts the decision and merges the stored
   * outcome into the operation store — even when it differs from the sent
   * action (the stored outcome wins; the panel closes without an error).
   */
  decide(
    operationId: string,
    input: OperationDecisionInput,
  ): Promise<OperationDecisionResult | null>;
  /** Fetch the tree now — a §9-capped frame dropped the detail fields. */
  refreshTree(): void;
}

const ChatAwaitingContext = createContext<ChatAwaiting | null>(null);

export function useChatAwaiting(): ChatAwaiting | null {
  return useContext(ChatAwaitingContext);
}

/**
 * F6 §10 read-only view: the caller's access level plus the reader label
 * fields (owner/project name). 'owner' is the default so bare ChatTree
 * fixtures and paths that never attach a detail behave as before.
 */
export interface ChatAccessView {
  readonly access: ChatAccess;
  readonly ownerName?: string | undefined;
  readonly projectName?: string | undefined;
}

const ChatAccessContext = createContext<ChatAccessView>({ access: 'owner' });

export function useChatAccess(): ChatAccessView {
  return useContext(ChatAccessContext);
}

function readChatAccess(tree: ChatTree): ChatAccessView {
  const detail = tree as Partial<{
    access: ChatAccess;
    ownerName: string;
    projectName: string;
  }>;
  return {
    access: detail.access === 'reader' ? 'reader' : 'owner',
    ownerName:
      typeof detail.ownerName === 'string' ? detail.ownerName : undefined,
    projectName:
      typeof detail.projectName === 'string' ? detail.projectName : undefined,
  };
}

export interface ChatRuntimeProps {
  readonly actorScope: string;
  readonly chatId: string;
  readonly tree: ChatTree;
  readonly effort?: 'high' | 'max';
  readonly documentVersionIds?: readonly string[];
  readonly documentUploads?: readonly ComposerDocumentUploadReference[];
  readonly onDocumentUploadsSent?: () => void;
  readonly workflowId?: string;
  readonly skillKeys?: readonly string[];
  readonly children: ReactNode;
  readonly onTreeRefresh?: (
    signal: AbortSignal,
    ifNoneMatch: string | undefined,
  ) => Promise<ChatGetResult>;
  /** The validator the latest non-poll tree write carried (the initial GET). */
  readonly treeEtag?: string | null;
  readonly onTreeUpdate?: (tree: ChatTree) => void;
  readonly onRunId?: (runId: string | undefined) => void;
  readonly onStreamState?: (state: 'reconnecting' | 'connected') => void;
  readonly onStopReady?: (stop: () => Promise<void>) => void;
}

export interface LeafStore {
  getSelectedLeafId(): string | null;
  setSelectedLeafId(leafId: string | null): void;
  /** Falls back to the server's viewed leaf when the selection vanished. */
  syncFromTree(tree: ChatTree): void;
  /**
   * The selection the server has not echoed back as the canonical viewed
   * leaf yet — client intent newer than anything a poll response can
   * carry — or null once an echo confirms it (or the leaf is canonical
   * anyway). A terminal reconcile must prefer it over a disagreeing
   * canonical leaf: the poll was evaluated from a tree generated before
   * the selection landed, so the canonical leaf is stale, never newer
   * (chat-thread:522 on run 47174210038 — the import snapped the branch
   * picker back to the regenerate sibling 50 ms after the click).
   */
  getPendingLeafId(): string | null;
  /**
   * Ends the pending protection without changing the selection. A mutation
   * (send/edit/regenerate) makes the server's auto-selected mutation leaf
   * the newer intent; protecting the pre-mutation selection past that
   * point would fight the very answer the user asked for.
   */
  releasePendingLeaf(): void;
}

/**
 * The single owner of the selected leaf for one chat runtime. Every write
 * is client intent — an explicit branch pick, the mutation leaf the
 * transport adopts, or a rollback — and starts unechoed: the server has
 * not confirmed it as the canonical viewed leaf, so a poll response
 * evaluated against it can only be stale. The echo itself retires the
 * protection in syncFromTree; canonical-derived states (the initial leaf,
 * the vanished-selection fallback) are never pending.
 */
export function createLeafStore(initial: string | null): LeafStore {
  let selected = initial;
  let pending = false;
  return {
    getSelectedLeafId: () => selected,
    setSelectedLeafId: (leafId) => {
      selected = leafId;
      pending = leafId !== null;
    },
    getPendingLeafId: () => (pending ? selected : null),
    releasePendingLeaf: () => {
      pending = false;
    },
    syncFromTree: (tree) => {
      if (
        selected !== null &&
        tree.messages.some((message) => message.id === selected)
      ) {
        if (tree.viewedLeafId === selected) pending = false;
        return;
      }
      selected = tree.viewedLeafId;
      pending = false;
    },
  };
}

export function ChatRuntime(props: ChatRuntimeProps) {
  return (
    <ChatRuntimeSession
      key={`${props.actorScope}:${props.chatId}`}
      {...props}
    />
  );
}

/** Whether the canonical-tree poll loop may run. The last fetched tree's
 * own active-run attestation is an independent leg: the transport's terminal
 * frame and the SDK settle can both clear before the canonical tree
 * terminalizes, and without it the loop dies mid-run — the terminal
 * reconcile never runs (chat-thread:376, run 46866817680). */
export function isTreePollEnabled(options: {
  readonly onTreeRefresh: unknown;
  readonly serverActiveRunId: string | undefined;
  readonly wireRunAttested: boolean;
  readonly status: string;
  readonly subagentOperationsPending?: boolean;
}): boolean {
  return Boolean(
    options.onTreeRefresh &&
    (options.serverActiveRunId !== undefined ||
      options.wireRunAttested ||
      options.subagentOperationsPending === true ||
      options.status === 'submitted' ||
      options.status === 'streaming'),
  );
}

/** A terminal parent can still have durable child work in flight: cancellation
 * marks the parent terminal before a claimed child reaches its step boundary.
 * The pending delegate operation is the canonical attestation that the child
 * terminal hook has not completed its operation/activity reconciliation yet. */
function hasPendingSubagentOperation(tree: ChatTree): boolean {
  return tree.messages.some(
    (message) =>
      message.role === 'assistant' &&
      message.operations.some(
        (operation) =>
          operation.toolName === 'delegate_subagent' &&
          operation.status === 'pending',
      ),
  );
}

function ChatRuntimeSession({
  actorScope,
  chatId,
  tree,
  effort = 'high',
  documentVersionIds,
  documentUploads,
  onDocumentUploadsSent,
  workflowId,
  skillKeys,
  children,
  onTreeRefresh,
  treeEtag,
  onTreeUpdate,
  onRunId,
  onStreamState,
  onStopReady,
}: ChatRuntimeProps) {
  const documentVersionIdsRef = useRef(documentVersionIds);
  const documentUploadsRef = useRef(documentUploads);
  const workflowIdRef = useRef(workflowId);
  const skillKeysRef = useRef(skillKeys);
  useEffect(() => {
    documentVersionIdsRef.current = documentVersionIds;
    documentUploadsRef.current = documentUploads;
    workflowIdRef.current = workflowId;
    skillKeysRef.current = skillKeys;
  }, [documentVersionIds, documentUploads, workflowId, skillKeys]);
  const [runId, setRunId] = useState<string | undefined>(
    () => findActiveRun(tree)?.runId,
  );
  const [serverActiveRunId, setServerActiveRunId] = useState<
    string | undefined
  >(() => findActiveRun(tree)?.runId);
  // The last fetched tree's own active-run attestation. The transport's
  // terminal frame and the SDK settle can both clear before the canonical
  // tree terminalizes; without this leg the poll loop dies mid-run and the
  // terminal reconcile never runs (chat-thread:376 on run 46866817680 —
  // the regenerate sibling stayed flat-parented with no branch navigator).
  const [wireRunAttested, setWireRunAttested] = useState(
    () => findActiveRun(tree) !== undefined,
  );
  // The armed run's identity mirrored synchronously: a send or regenerate
  // can arm a new run inside the terminal stop/settle window, where the
  // closure's state snapshot still holds the terminalized run — clearing
  // or invalidating on that stale view kills the new run's stream and
  // drops its arm (chat-thread:493 on run 46894389965 — the streamed
  // regenerate sibling vanished mid-stop and the poll loop died).
  const serverActiveRunIdRef = useRef<string | undefined>(serverActiveRunId);
  const armServerActiveRunId = useCallback((next: string | undefined) => {
    serverActiveRunIdRef.current = next;
    setServerActiveRunId(next);
  }, []);
  // Orphaned submissions, keyed by the submission's user message id with the
  // orphaning time: the caller aborted the mutation fetch after the server may
  // have committed the run, so the client never learned its run id. The tree
  // reconcile cancels such runs through the existing cancel path instead of
  // adopting them — the user already pressed Stop.
  const orphanedSubmissionsRef = useRef(new Map<string, number>());
  const [orphanedSubmissionsVersion, setOrphanedSubmissionsVersion] =
    useState(0);
  const orphanCancelAttemptsRef = useRef(new Map<string, number>());
  const hasOrphanedSubmissions = useMemo(
    () => orphanedSubmissionsRef.current.size > 0,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the version counter is the reactivity key: the ref holds the keys for async closures, the counter re-renders when they change
    [orphanedSubmissionsVersion],
  );
  const [selectionSaveFailed, setSelectionSaveFailed] = useState(false);
  const [leafStore] = useState(() => createLeafStore(tree.viewedLeafId));
  const onRunIdRef = useRef(onRunId);
  const onStreamStateRef = useRef(onStreamState);
  const onStopReadyRef = useRef(onStopReady);
  const streamReconnectingRef = useRef(false);
  const streamFrameSeenRef = useRef(false);
  // The runId most recently attested by a fetched tree (as the tree's active
  // run or as a message stamped with it). Only an unattested send-side runId
  // can be a pre-commit stale view; a wire-acknowledged run's terminal tree
  // is authoritative.
  const wireAckedRunIdRef = useRef<string | undefined>(
    findActiveRun(tree)?.runId,
  );
  useEffect(() => {
    onRunIdRef.current = onRunId;
  }, [onRunId]);
  useEffect(() => {
    onStreamStateRef.current = onStreamState;
  }, [onStreamState]);
  useEffect(() => {
    onStopReadyRef.current = onStopReady;
  }, [onStopReady]);

  const handleRunId = useCallback(
    (nextRunId: string | undefined) => {
      setRunId(nextRunId);
      armServerActiveRunId(nextRunId);
      onRunIdRef.current?.(nextRunId);
    },
    [armServerActiveRunId],
  );
  const client = useMemo(() => createChatClient({ baseUrl: '/api' }), []);
  const activeRun = findActiveRun(tree);
  // The operation store merges wire events, snapshot/operation summaries,
  // canonical tree ops and decide results into one map keyed by operationId.
  const operationsRef = useRef(new Map<string, ChatOperationRecord>());
  const [operationsVersion, setOperationsVersion] = useState(0);
  const mergeOperation = useCallback(
    (update: StreamOperationUpdate | ChatOperationRecord) => {
      const previous = operationsRef.current.get(update.operationId);
      const next = mergeOperationRecord(previous, update);
      if (next === previous) return;
      operationsRef.current.set(update.operationId, next);
      setOperationsVersion((version) => version + 1);
    },
    [],
  );
  const getOperation = useCallback(
    (operationId: string | undefined) =>
      operationId === undefined
        ? undefined
        : operationsRef.current.get(operationId),
    [],
  );
  const refreshTreeNowRef = useRef<() => void>(() => undefined);
  const transport = useMemo(
    () =>
      new LexonChatTransport({
        baseUrl: '/api',
        chatId,
        actorScope,
        getSelectedLeafId: leafStore.getSelectedLeafId,
        setSelectedLeafId: leafStore.setSelectedLeafId,
        releaseSelectedLeaf: leafStore.releasePendingLeaf,
        effort,
        getDocumentVersionIds: () => documentVersionIdsRef.current,
        getDocumentUploads: () => documentUploadsRef.current,
        ...(onDocumentUploadsSent ? { onDocumentUploadsSent } : {}),
        getWorkflowId: () => workflowIdRef.current,
        getSkillKeys: () => skillKeysRef.current,
        onStreamState: (state) => {
          streamReconnectingRef.current = state === 'reconnecting';
          onStreamStateRef.current?.(state);
        },
        onOperation: (operation) => mergeOperation(operation),
        onOperationSummaryMissing: () => refreshTreeNowRef.current(),
        onStreamFrame: () => {
          streamFrameSeenRef.current = true;
        },
        onSubmissionOrphaned: (userMessageId) => {
          orphanedSubmissionsRef.current.set(userMessageId, Date.now());
          setOrphanedSubmissionsVersion((version) => version + 1);
        },
        ...(activeRun ? { initialRunId: activeRun.runId } : {}),
        onRunId: handleRunId,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the transport is created once per actor and chat; effort, active run and callbacks are read through setters and refs, and recreating it would drop the open stream
    [actorScope, chatId],
  );
  // Canonical ops feed the same store; they never downgrade a decided state.
  useEffect(() => {
    for (const message of tree.messages)
      if (message.role === 'assistant')
        for (const operation of message.operations) mergeOperation(operation);
  }, [tree, mergeOperation]);

  const repository = useMemo(() => toMessageRepository(tree), [tree]);
  const createMessage = useCallback(toCreateChatMessage, []);

  const chat = useChat<ChatUIMessage>({
    id: chatId,
    resume: false,
    transport,
  });
  const chatStatusRef = useRef(chat.status);
  chatStatusRef.current = chat.status;
  // useChat destructures a render-time snapshot, so `chat.messages` inside
  // an async closure is frozen at its own render; the ref trails the
  // latest render instead — the freshest view this architecture offers.
  const chatMessagesRef = useRef(chat.messages);
  chatMessagesRef.current = chat.messages;
  const previousChatStatusRef = useRef(chat.status);
  // The wire's active-run flag clears at run end; the canonical tree is
  // authoritative from that instant. Waiting for the next poll tick (up to
  // the 5 s calm interval, or never if the loop toggled off) leaves the
  // streamed flat parentage — a regenerated sibling appended under the
  // previous answer — visible with no branch navigator. Refresh at the
  // moment the SDK run leaves submitted/streaming instead.
  useEffect(() => {
    const previous = previousChatStatusRef.current;
    previousChatStatusRef.current = chat.status;
    if (previous !== chat.status)
      debugTreePoll('status', { from: previous, to: chat.status });
    const runJustEnded =
      (previous === 'submitted' || previous === 'streaming') &&
      chat.status !== 'submitted' &&
      chat.status !== 'streaming';
    if (runJustEnded) refreshTreeNowRef.current();
  }, [chat.status]);
  // Spec item 16: poll at 1 s until the first stream frame of the active run.
  // streamFrameSeenRef is set by the transport when a chunk is delivered —
  // the SDK's `streaming` status only means a response opened, not that a
  // frame arrived.
  const threadRuntimeRef = useRef<
    ReturnType<typeof useAISDKRuntime>['thread'] | undefined
  >(undefined);
  const runtime = useAISDKRuntime(chat, {
    joinStrategy: 'none',
    messageRepository: repository,
    toCreateMessage: createMessage,
    unstable_onBranchChange: ({
      headId,
      visibleMessageIds,
    }: {
      readonly headId: string | null;
      readonly visibleMessageIds?: readonly string[];
    }) => {
      debugTreePoll('branchChange', {
        headId,
        visible: visibleMessageIds?.length ?? null,
        status: chatStatusRef.current,
        leafBefore: leafStore.getSelectedLeafId(),
      });
      if (headId === null) return;
      leafStore.setSelectedLeafId(headId);
      setSelectionSaveFailed(false);
      void transport
        .selectLeaf(headId, () =>
          client.setViewedLeaf(chatId, { leafId: headId }),
        )
        .then(() => setSelectionSaveFailed(false))
        .catch(() => setSelectionSaveFailed(true));
    },
  });
  threadRuntimeRef.current = runtime.thread;

  useEffect(() => {
    transport.setEffort(effort);
  }, [effort, transport]);

  useEffect(() => {
    streamFrameSeenRef.current = false;
    // An orphaned run is never adopted: the user already stopped it, and the
    // reconcile below cancels it — resuming its stream would resurrect the
    // very run the stop was meant to end.
    const orphaned =
      activeRun !== undefined &&
      (orphanedSubmissionsRef.current.has(activeRun.parentId) ||
        (activeRun.requestId != null &&
          orphanedSubmissionsRef.current.has(activeRun.requestId)));
    transport.syncActiveRun(orphaned ? undefined : activeRun?.runId);
    if (activeRun && !orphaned) {
      wireAckedRunIdRef.current = activeRun.runId;
      armServerActiveRunId(activeRun.runId);
      setRunId(activeRun.runId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed to the run id only; activeRun is rebuilt from the tree each render
  }, [activeRun?.runId, transport]);

  const debugTreePoll = (event: string, detail: Record<string, unknown>) => {
    // CI-only forensic hook for the edit/regenerate terminal race: e2e specs
    // enable it through localStorage and scrape console output into the test
    // artifacts on failure. Silent everywhere else.
    try {
      if (window.localStorage.getItem('lexon:debugTreePoll') !== '1') return;
      console.log(
        `[lexon:tree-poll] ${event} ${JSON.stringify({ t: Date.now() % 100000, ...detail })}`,
      );
    } catch {
      // Never let diagnostics break the runtime.
    }
  };
  const refreshTree = async (
    signal: AbortSignal,
    ifNoneMatch: string | undefined,
  ) => {
    if (!onTreeRefresh) return;
    debugTreePoll('poll', { ifNoneMatch: ifNoneMatch ?? null });
    try {
      const result = await onTreeRefresh(signal, ifNoneMatch);
      if (signal.aborted) {
        debugTreePoll('aborted', { stage: 'post-fetch' });
        return;
      }
      // A 304 keeps the current tree object untouched: no leaf sync, no
      // onTreeUpdate, no state update.
      if (result.notModified) {
        debugTreePoll('notModified', { etag: result.etag ?? null });
        return { etag: result.etag };
      }
      const freshTree = result.tree;
      leafStore.syncFromTree(freshTree);
      const selectedLeafId = leafStore.getSelectedLeafId();
      const refreshedTree =
        selectedLeafId !== null && selectedLeafId !== freshTree.viewedLeafId
          ? { ...freshTree, viewedLeafId: selectedLeafId }
          : freshTree;
      onTreeUpdate?.(refreshedTree);
      const freshRun = findActiveRun(freshTree);
      setWireRunAttested(freshRun !== undefined);
      debugTreePoll('tree', {
        freshRun: freshRun?.runId ?? null,
        messages: freshTree.messages.length,
        viewedLeaf: freshTree.viewedLeafId ?? null,
      });
      // Orphan reconciliation runs on the freshly fetched tree — the only
      // canonical view this component owns. A run whose submission the user
      // aborted (Stop in the commit window) is cancelled through the existing
      // path, never adopted; the cancel retries while the run stays active
      // because the cancel POST itself can die on the network. Keys retire
      // once the outcome is decided: the run terminalized, or the server
      // never committed and the grace elapsed.
      const orphans = orphanedSubmissionsRef.current;
      const orphanedFreshRun =
        freshRun !== undefined &&
        (orphans.has(freshRun.parentId) ||
          (freshRun.requestId != null && orphans.has(freshRun.requestId)));
      if (orphanedFreshRun && freshRun) {
        const lastAttempt =
          orphanCancelAttemptsRef.current.get(freshRun.runId) ?? 0;
        if (Date.now() - lastAttempt >= 2_000) {
          orphanCancelAttemptsRef.current.set(freshRun.runId, Date.now());
          void transport.stopRun(freshRun.runId).catch(() => {});
        }
      }
      if (orphans.size > 0) {
        let retired = false;
        for (const [orphanKey, orphanedAt] of orphans) {
          // Keys are user message ids (send/edit) or regenerate requestIds —
          // match either the parentage or the exposed mutation requestId.
          const runMessages = freshTree.messages.filter(
            (message): message is Extract<ChatMessage, { role: 'assistant' }> =>
              message.role === 'assistant' &&
              (message.parentId === orphanKey ||
                message.requestId === orphanKey),
          );
          const nonterminal = runMessages.some(
            (message) =>
              message.status === 'queued' ||
              message.status === 'running' ||
              message.status === 'cancelling' ||
              message.status === 'awaiting_approval',
          );
          if (
            (runMessages.length > 0 && !nonterminal) ||
            (runMessages.length === 0 && Date.now() - orphanedAt > 120_000)
          ) {
            orphans.delete(orphanKey);
            retired = true;
          }
        }
        if (retired) setOrphanedSubmissionsVersion((version) => version + 1);
      }
      if (freshRun && !orphanedFreshRun) {
        wireAckedRunIdRef.current = freshRun.runId;
        armServerActiveRunId(freshRun.runId);
        setRunId(freshRun.runId);
        transport.syncActiveRun(freshRun.runId);
        // A regenerate racing the leaf switch leaves the streamed answer
        // parented to the previous one; the canonical tree is authoritative
        // mid-run too, so the flat chain never reaches the user.
        const runningThreadRuntime = threadRuntimeRef.current;
        if (runningThreadRuntime) {
          const runningRepository = runningThreadRuntime.export();
          const repaired = repairActiveRunParentage(
            runningRepository,
            freshRun,
          );
          if (repaired !== runningRepository)
            runningThreadRuntime.import(repaired);
        }
      } else {
        const threadRuntime = threadRuntimeRef.current;
        const visibleMessagesBeforeStop = threadRuntime?.getState().messages;
        const selectedLeafBeforeStop = leafStore.getSelectedLeafId();
        const hostTailBeforeStop = chatMessagesRef.current.at(-1)?.id;
        const sdkRunIsActive =
          chatStatusRef.current === 'submitted' ||
          chatStatusRef.current === 'streaming';
        debugTreePoll('terminal', {
          sdkRunIsActive,
          visibleMessages: visibleMessagesBeforeStop?.length ?? null,
          selectedLeaf: selectedLeafBeforeStop,
        });
        // A never-settling SDK stop must not gate the reconcile: the wire
        // already says the run is done. `ai` 7.0.159 AbstractChat#stop
        // awaits the active response's completionPromise and the job
        // executor — a stalled stream never settles. But killing the stream
        // drops a finish frame still in flight, so a healthy stream gets a
        // short settle grace first (chat-recovery:900 — the urgent cadence
        // now reaches this branch ~1 s after wire-terminal, inside the
        // finish frame's own delivery window) and the invalidation waits for
        // that grace — invalidating first would cancel the very delivery the
        // grace is meant to preserve (chat-recovery:1051 on run
        // 46619898337). A status-active send is still in flight — not a
        // stuck stream — while the wire cannot have evaluated it: either the
        // response is open but no data frame and no run id have arrived yet,
        // or the tree carries no message produced by the send's run — the
        // selected leaf still points at the pre-send leaf in that window —
        // (a freshRun:null response evaluated before the regenerate commit,
        // chat-thread:493 on run 46789679526). Nothing a stale view says is
        // authoritative: not the stop, and not the reconcile either —
        // importing it ends the run client-side and the poll loop dies
        // before the wire catches up. That proof of staleness survives an
        // SDK failure too: when a run is armed but its stream errors before
        // the first frame, a tree without an assistant message stamped with
        // that run still predates the mutation commit. Treating it as
        // terminal clears the armed run and strands the canonical answer
        // (chat-thread:522 on run 47174210038). A pre-commit tree cannot
        // contain a message our run produced, so once the tree carries an
        // assistant message stamped with serverActiveRunId the terminal view
        // is authoritative again.
        const armedServerRunId = serverActiveRunIdRef.current;
        const wireRunPending =
          (armedServerRunId === undefined && !streamFrameSeenRef.current) ||
          (armedServerRunId !== undefined &&
            armedServerRunId !== wireAckedRunIdRef.current &&
            !freshTree.messages.some(
              (message) =>
                message.role === 'assistant' &&
                message.runId === armedServerRunId,
            ));
        if (
          wireRunPending &&
          (sdkRunIsActive || armedServerRunId !== undefined)
        ) {
          debugTreePoll('pending', {
            leaf: selectedLeafBeforeStop,
            serverActiveRunId: armedServerRunId ?? null,
          });
          return { etag: result.etag };
        }
        // The run this terminal pass is processing. A send or regenerate
        // can arm a different run inside the settle grace / stop window —
        // the pending guard evaluated once at entry cannot see it — and
        // every step below (stop, invalidate, clears, the reconcile import)
        // must stay scoped to the run that actually terminalized.
        const terminalRunId = serverActiveRunId;
        const armedRunSuperseded = () =>
          serverActiveRunIdRef.current !== terminalRunId;
        if (sdkRunIsActive) {
          const stopStartedAt = Date.now();
          const stopOutcome = await stopStuckStream({
            stop: () => {
              if (armedRunSuperseded()) return;
              // `chat.stop()` aborts the SDK's pending message
              // preparations — an un-armed submission in flight is one
              // (its mutation unresolved, the host array already truncated
              // or extended), and stopping here assassinates it: it dies
              // into status:error and the next pass imports the pre-edit
              // canonical path over it (chat-thread:452, run 46935547519).
              // Skip the stop in both of its shapes — the transport's
              // precise window (sendMessages entered, run not yet armed),
              // and a changed host tail: stream settlement rewrites the
              // streaming assistant in place, so a tail change means the
              // host array was structurally altered by something this pass
              // cannot reconcile. The in-flight-submission bail below then
              // abandons the pass.
              if (transport.hasInFlightSubmission) return;
              if (chatMessagesRef.current.at(-1)?.id !== hostTailBeforeStop)
                return;
              transport.invalidateActiveRunStream();
              return chat.stop();
            },
            isActive: () =>
              !signal.aborted &&
              !armedRunSuperseded() &&
              (chatStatusRef.current === 'submitted' ||
                chatStatusRef.current === 'streaming'),
            settleGraceMs: STREAM_SETTLE_GRACE_MS,
            budgetMs: STOP_BUDGET_MS,
          });
          debugTreePoll('stop', {
            outcome: stopOutcome,
            durationMs: Date.now() - stopStartedAt,
          });
        }
        // A send armed a new run mid-stop: this pass's tree is not
        // authoritative for it — invalidating kills its stream, clearing
        // drops its arm so the poll loop dies, and importing the stale
        // reconcile evicts its streamed sibling (chat-thread:493 on run
        // 46894389965). The new run's own terminal pass reconciles later.
        if (armedRunSuperseded()) {
          debugTreePoll('superseded', {
            terminalRunId: terminalRunId ?? null,
            armed: serverActiveRunIdRef.current ?? null,
          });
          return { etag: result.etag };
        }
        // The un-armed submission the stop guard above protected still
        // arms no run, so the supersede guard cannot see it — the same
        // assassination mechanism documented at the stop, through the
        // import instead of the stop. Key on the transport's exact
        // in-flight window only: the SDK status must NOT gate this bail,
        // because the terminal pass exists precisely for the streams that
        // never settle — bailing on a streaming status starves the
        // canonical import forever ('Thinking' never becomes the answer).
        // Bailing on the flag is self-healing: the submission's own
        // terminal pass reconciles once it arms.
        if (transport.hasInFlightSubmission) {
          debugTreePoll('inFlightSubmission', {
            status: chatStatusRef.current,
            terminalRunId: terminalRunId ?? null,
          });
          return { etag: result.etag };
        }
        // Post-grace cleanup for the paths that skipped the stop block (the
        // stream settled on its own or was never the SDK's problem): stale
        // stream objects are dropped here so a later send never resumes a
        // dead stream. Idempotent — the stuck-stream path already ran it.
        // A wire-unacknowledged submission keeps its stream: invalidating
        // here would abort the send the pending branch is meant to protect.
        if (!(sdkRunIsActive && wireRunPending))
          transport.invalidateActiveRunStream();
        // The wire said terminal — the acknowledged run id is stale for the
        // next pass even when this refresh is superseded mid-stop, so the
        // cleanup cannot wait for the reconcile.
        wireAckedRunIdRef.current = undefined;
        armServerActiveRunId(undefined);
        setRunId(undefined);
        transport.syncActiveRun(undefined);
        if (signal.aborted) {
          debugTreePoll('aborted', { stage: 'post-stop' });
          return;
        }
        const currentThreadRuntime = threadRuntimeRef.current;
        if (currentThreadRuntime) {
          const currentRepository = currentThreadRuntime.export();
          // A selection the server has not echoed yet outranks the
          // canonical leaf: this tree was generated without it, so the
          // canonical leaf is the stale one. The mid-stop branch change the
          // branchChangedDuringStop pass-through covered is the same fact —
          // the click writes the pending selection — so the lifecycle
          // subsumes it. Mutation-initiated releases and echoed selections
          // fall through to the canonical leaf exactly as before.
          const pendingLeaf = leafStore.getPendingLeafId();
          const userSelectedHeadId =
            pendingLeaf !== null && pendingLeaf !== freshTree.viewedLeafId
              ? pendingLeaf
              : undefined;
          const reconciled = reconcileCanonicalTerminalMessages(
            currentRepository,
            freshTree,
            userSelectedHeadId,
            visibleMessagesBeforeStop,
          );
          debugTreePoll('reconcile', {
            before: currentRepository.messages.length,
            after: reconciled.messages.length,
            headBefore: currentRepository.headId ?? null,
            headAfter: reconciled.headId ?? null,
            pendingLeaf: pendingLeaf ?? null,
          });
          debugTreePoll('import', {
            hostTail: chat.messages.at(-1)?.id?.slice(0, 8) ?? null,
            hostCount: chat.messages.length,
            status: chatStatusRef.current,
          });
          importCanonicalTerminalRepository(
            currentThreadRuntime,
            reconciled,
            chat.setMessages,
          );
        } else {
          debugTreePoll('noThreadRuntime', {});
        }
      }
      return { etag: result.etag };
    } catch (error) {
      // Keep controls locked until an authoritative refresh succeeds; the
      // polling hook counts the failure and keeps going.
      debugTreePoll('error', {
        message: error instanceof Error ? error.message : String(error),
        aborted: signal.aborted,
      });
      if (signal.aborted) return;
      throw error;
    }
  };
  const { refreshNow: refreshTreeNow } = useTreePolling({
    // The wire's run id is not the only active signal: the transport clears
    // it on its terminal frame while the SDK status can still say streaming,
    // and a fresh send is status-active before the wire ever reports a run.
    // If enablement keys only on the wire id the loop dies mid-run and the
    // terminal reconcile never runs (run-46612319701: the regenerate sibling
    // landed with no branch navigator).
    // Orphaned submissions keep the poll alive past the SDK settle: the
    // committed server run only surfaces in a fetched tree, and the reconcile
    // cannot cancel what it never sees.
    enabled:
      isTreePollEnabled({
        onTreeRefresh,
        serverActiveRunId,
        wireRunAttested,
        status: chat.status,
        subagentOperationsPending: hasPendingSubagentOperation(tree),
      }) || hasOrphanedSubmissions,
    fetchTree: refreshTree,
    // Spec item 16 covers the pre-frame window; the run-46571385772 trace
    // showed the terminal reconcile missing the assertion window because
    // `streaming` polled at the 5 s calm cadence — the terminal
    // observation must land at the 1 s cadence while a run is active.
    isUrgent: () =>
      streamReconnectingRef.current ||
      chatStatusRef.current === 'submitted' ||
      chatStatusRef.current === 'streaming' ||
      !streamFrameSeenRef.current,
    onFailures: () => onStreamStateRef.current?.('reconnecting'),
    resetKey: chatId,
    seedEtag: treeEtag ?? null,
  });
  refreshTreeNowRef.current = refreshTreeNow;

  const decideOperation = useCallback(
    async (operationId: string, input: OperationDecisionInput) => {
      const activeRunId = serverActiveRunId ?? runId;
      if (!activeRunId) return null;
      const result = await client.decideOperation(
        activeRunId,
        operationId,
        input,
      );
      // The stored outcome wins over the sent action (two-tab races, §6.3).
      mergeOperation({
        operationId,
        status: result.status,
        decidedAt: result.decidedAt,
        decision: result.decision,
      });
      return result;
    },
    [client, mergeOperation, runId, serverActiveRunId],
  );

  const initialRunId = activeRun?.runId;
  const resumedRunRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!initialRunId || resumedRunRef.current === initialRunId) return;
    if (activeRun && orphanedSubmissionsRef.current.has(activeRun.parentId))
      return;
    if (!chat.messages.some((message) => message.id === activeRun?.id)) return;
    resumedRunRef.current = initialRunId;
    void chat.resumeStream();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed to the active-run message and its arrival; chat is a new object each render and would re-resume the stream
  }, [activeRun?.id, chat.messages, chat.resumeStream, initialRunId]);

  const stop = useCallback(async () => {
    await transport.stopRun(serverActiveRunId ?? runId);
    runtime.thread.cancelRun();
  }, [runId, runtime.thread, serverActiveRunId, transport]);
  const onStopReadyCallback = useCallback(() => {
    onStopReadyRef.current?.(stop);
  }, [stop]);
  useEffect(() => {
    onStopReadyCallback();
  }, [onStopReadyCallback]);
  useEffect(() => () => transport.close(), [transport]);
  useEffect(() => {
    onRunIdRef.current?.(runId);
  }, [runId]);

  const accessView = useMemo(() => readChatAccess(tree), [tree]);

  return (
    <ChatStopContext.Provider value={stop}>
      <ChatActiveRunContext.Provider value={serverActiveRunId !== undefined}>
        <ChatAccessContext.Provider value={accessView}>
          <AssistantRuntimeProvider runtime={runtime}>
            <ChatAwaitingBridge
              runId={serverActiveRunId ?? runId}
              version={operationsVersion}
              getOperation={getOperation}
              decide={decideOperation}
              refreshTree={() => refreshTreeNowRef.current()}
            >
              {children}
            </ChatAwaitingBridge>
            {selectionSaveFailed ? (
              <span role="alert">
                Could not save this branch selection. Reload the conversation
                before sending another message.
              </span>
            ) : null}
          </AssistantRuntimeProvider>
        </ChatAccessContext.Provider>
      </ChatActiveRunContext.Provider>
    </ChatStopContext.Provider>
  );
}

/**
 * Reads the thread's last assistant message to decide whether the run waits
 * for the user: a paused metadata status or a tool part whose approval is
 * still unanswered (and whose stored status has not already settled — the
 * stored outcome wins in two-tab races).
 */
function ChatAwaitingBridge({
  runId,
  version,
  getOperation,
  decide,
  refreshTree,
  children,
}: {
  readonly runId: string | undefined;
  readonly version: number;
  readonly getOperation: ChatAwaiting['getOperation'];
  readonly decide: ChatAwaiting['decide'];
  readonly refreshTree: () => void;
  readonly children: ReactNode;
}) {
  const pendingOperationId = useAuiState((state) => {
    const last = state.thread.messages.at(-1);
    if (last?.role !== 'assistant') return undefined;
    const part = last.parts.find(
      (part) =>
        part.type === 'tool-call' &&
        part.approval !== undefined &&
        part.approval.approved === undefined &&
        part.approval.resolution === undefined &&
        part.result === undefined,
    );
    return part?.type === 'tool-call'
      ? (part.approval as { id?: string } | undefined)?.id
      : undefined;
  });
  const metadataAwaiting = useAuiState((state) => {
    const last = state.thread.messages.at(-1);
    if (last?.role !== 'assistant') return false;
    const custom = last.metadata?.custom as { status?: unknown } | undefined;
    return custom?.status === 'awaiting_approval';
  });
  const pendingOperation = getOperation(pendingOperationId);
  const pending =
    pendingOperationId !== undefined &&
    !isDecidedOperationStatus(pendingOperation?.status)
      ? pendingOperationId
      : undefined;
  const value = useMemo<ChatAwaiting>(
    () => ({
      paused: metadataAwaiting || pending !== undefined,
      runId,
      pendingOperationId: pending,
      version,
      getOperation,
      decide,
      refreshTree,
    }),
    [
      metadataAwaiting,
      pending,
      runId,
      version,
      getOperation,
      decide,
      refreshTree,
    ],
  );
  return (
    <ChatAwaitingContext.Provider value={value}>
      {children}
    </ChatAwaitingContext.Provider>
  );
}

function mergeOperationRecord(
  previous: ChatOperationRecord | undefined,
  update: StreamOperationUpdate | ChatOperationRecord,
): ChatOperationRecord {
  if (!previous) return { ...update } as ChatOperationRecord;
  let changed = false;
  const next: Record<string, unknown> = { ...previous };
  for (const [key, value] of Object.entries(update)) {
    if (value === undefined) continue;
    if (key === 'status') continue;
    if (next[key] !== value) {
      next[key] = value;
      changed = true;
    }
  }
  if (update.status !== undefined && update.status !== previous.status) {
    // A stale tree or re-emitted event must not reopen a decided op.
    const downgrade =
      isDecidedOperationStatus(previous.status) &&
      (update.status === 'awaiting_approval' || update.status === 'pending');
    if (!downgrade) {
      next.status = update.status;
      changed = true;
    }
  }
  return changed ? (next as unknown as ChatOperationRecord) : previous;
}

type ChatComposerCancelProps = Omit<
  ComponentProps<typeof ComposerPrimitive.Cancel>,
  'onClick'
>;

export function ChatComposerCancel(props: ChatComposerCancelProps) {
  const stop = useContext(ChatStopContext);
  const [failed, setFailed] = useState(false);
  if (!stop)
    throw new Error('ChatComposerCancel must be used inside ChatRuntime.');
  return (
    <>
      <Button
        {...props}
        onClick={(event) => {
          event.preventDefault();
          setFailed(false);
          void stop().catch(() => setFailed(true));
        }}
      />
      {failed ? (
        <span role="alert">
          Unable to stop this response. Please try again.
        </span>
      ) : null}
    </>
  );
}

function toMessageRepository(tree: ChatTree) {
  return {
    headId: tree.viewedLeafId,
    messages: tree.messages.map((message) => ({
      parentId: message.parentId,
      message: toUIMessage(message),
    })),
  };
}

function toCreateChatMessage<UI_MESSAGE extends UIMessage = UIMessage>(
  message: AppendMessage,
): CreateUIMessage<UI_MESSAGE> {
  const textParts = message.content.filter(
    (
      part,
    ): part is Extract<(typeof message.content)[number], { type: 'text' }> =>
      part.type === 'text',
  );
  if (textParts.length !== message.content.length)
    throw new Error('Only text messages are supported in this chat.');
  const sourceId = message.sourceId;
  return {
    id: crypto.randomUUID(),
    role: 'user',
    parts: textParts.map(({ text }) => ({ type: 'text', text })),
    ...(typeof sourceId === 'string'
      ? { metadata: { chatOperation: { type: 'edit', sourceId } } }
      : {}),
  } as CreateUIMessage<UI_MESSAGE>;
}

/**
 * Canonical ops carry no position on the wire; the stored text marks each
 * generation boundary with a blank line — the text a paused generation
 * produced ends where its record renders. The text is therefore split at
 * `\n\n` runs (skipping fenced code blocks, whose blank lines are not
 * boundaries) and the k-th op part lands after the k-th segment — the
 * position its streamed tool part occupied.
 */
function splitTextSegments(text: string): {
  readonly segments: string[];
  /** The offset at which each segment ends — the start of the following
   *  `\n\n` run, or `text.length` for the last. */
  readonly ends: number[];
} {
  const segments: string[] = [];
  const ends: number[] = [];
  let fenced = false;
  let start = 0;
  let index = 0;
  while (index < text.length) {
    if (text.startsWith('```', index)) {
      fenced = !fenced;
      index += 3;
      continue;
    }
    if (!fenced && text[index] === '\n') {
      let end = index;
      while (end < text.length && text[end] === '\n') end += 1;
      if (end - index >= 2) {
        segments.push(text.slice(start, index));
        ends.push(index);
        start = end;
      }
      index = end;
      continue;
    }
    index += 1;
  }
  segments.push(text.slice(start));
  ends.push(text.length);
  return { segments, ends };
}

/** The segment whose end covers the streamed char offset, or -1/overflow. */
function segmentIndexForOffset(
  ends: readonly number[],
  offset: number,
): number {
  let index = -1;
  for (let i = 0; i < ends.length; i += 1) {
    if (ends[i]! <= offset) index = i;
    else break;
  }
  return index;
}

/**
 * Splice op parts between text segments: `positions[i]` is the index of the
 * segment the i-th op follows (-1 anchors before the first segment, an
 * out-of-range index the tail); with no positions op k follows segment k.
 */
function interleaveOpsWithText<P>(
  text: string,
  operationParts: readonly P[],
  positions?: readonly number[],
): Array<P | { type: 'text'; text: string }> {
  if (operationParts.length === 0)
    return text ? [{ type: 'text' as const, text }] : [];
  if (!text) return [...operationParts];
  const { segments } = splitTextSegments(text);
  const before: P[] = [];
  const tail: P[] = [];
  const after = new Map<number, P[]>();
  operationParts.forEach((part, index) => {
    const position = positions?.[index] ?? index;
    if (position < 0) before.push(part);
    else if (position >= segments.length) tail.push(part);
    else {
      const bucket = after.get(position);
      if (bucket) bucket.push(part);
      else after.set(position, [part]);
    }
  });
  const parts: Array<P | { type: 'text'; text: string }> = [...before];
  segments.forEach((segment, index) => {
    if (segment !== '') parts.push({ type: 'text' as const, text: segment });
    for (const part of after.get(index) ?? []) parts.push(part);
  });
  return [...parts, ...tail];
}

/**
 * Where the streamed tool parts sat, measured as the character count of
 * streamed text that came before them; the canonical text's `\n\n`
 * boundaries turn that back into a segment index.
 */
function toolBoundaryOffsets(content: readonly unknown[]): {
  readonly byId: Map<string, number>;
  readonly inOrder: number[];
} {
  const byId = new Map<string, number>();
  const inOrder: number[] = [];
  let textLength = 0;
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    const type = (part as { type?: unknown }).type;
    if (type === 'text') {
      const text = (part as { text?: unknown }).text;
      if (typeof text === 'string') textLength += text.length;
      continue;
    }
    if (type !== 'tool-call') continue;
    inOrder.push(textLength);
    const record = part as { toolCallId?: unknown; approval?: unknown };
    const id =
      typeof record.toolCallId === 'string'
        ? record.toolCallId
        : record.approval && typeof record.approval === 'object'
          ? (record.approval as { id?: unknown }).id
          : undefined;
    if (typeof id === 'string' && !byId.has(id)) byId.set(id, textLength);
  }
  return { byId, inOrder };
}

function toUIMessage(message: ChatMessage): ChatUIMessage {
  if (message.role === 'user')
    return {
      id: message.id,
      role: 'user',
      parts: [{ type: 'text', text: message.text }],
    };
  return {
    id: message.id,
    role: 'assistant',
    parts: [
      ...(message.documentWait ?? []).map(
        (activity) =>
          ({
            type: 'data-document-wait',
            id: activity.operationId,
            data: activity,
          }) as ChatUIMessage['parts'][number],
      ),
      ...(message.reasoningSummary
        ? [{ type: 'reasoning' as const, text: message.reasoningSummary }]
        : []),
      ...(message.citations ?? []).map(
        (citation) =>
          ({
            type: 'data-citation',
            id: citation.citationId,
            data: citation,
          }) as ChatUIMessage['parts'][number],
      ),
      ...(message.workflowApplied ?? []).map(
        (applied, index) =>
          ({
            type: 'data-workflow-applied',
            id: applied.operationId ?? `workflow-applied-${index}`,
            data: applied,
          }) as ChatUIMessage['parts'][number],
      ),
      ...(message.subagentActivity ?? []).map(
        (activity) =>
          ({
            type: 'data-subagent',
            id: activity.delegationId,
            data: activity,
          }) as ChatUIMessage['parts'][number],
      ),
      ...interleaveOpsWithText(message.text, [
        ...(message.searchActivity ?? []).map(
          (activity) =>
            ({
              type: 'data-search-activity',
              id: activity.operationId,
              data: activity,
            }) as ChatUIMessage['parts'][number],
        ),
        // F11: web research pills hydrate from the same rows the stream
        // persisted — the union discriminates on shape (query+results for
        // searches, url for reads), mirroring the wire frames exactly.
        ...(message.webActivity ?? []).map(
          (activity) =>
            ({
              type: 'query' in activity ? 'data-web-search' : 'data-web-read',
              id: activity.operationId,
              data: activity,
            }) as ChatUIMessage['parts'][number],
        ),
        // F21: skill rows hydrate from the same metadata the stream persisted;
        // the union discriminates by the reference path and never carries body
        // or reference content into the transcript surface.
        ...(message.skillActivity ?? []).map(
          (activity) =>
            ({
              type:
                'path' in activity ? 'data-skill-reference' : 'data-skill-load',
              id: activity.operationId,
              data: activity,
            }) as ChatUIMessage['parts'][number],
        ),
        ...message.operations
          .filter(
            (operation) =>
              operation.toolName !== 'load_skill' &&
              operation.toolName !== 'read_skill_reference',
          )
          .map(operationToToolPart),
      ]),
    ],
    metadata: {
      status: message.status,
      reasoningDurationMs: message.reasoningDurationMs,
      feedback: message.feedback,
      loadedFromServer: true,
    },
  };
}

/**
 * Canonical operations render as tool parts so a reloaded tree shows the
 * same rows the live stream built — a pending op restores its docked panel.
 */
function operationToToolPart(
  operation: ChatOperationSnapshot,
): ChatUIMessage['parts'][number] {
  const status = operation.status;
  const denied =
    status === 'rejected' || status === 'dismissed' || status === 'expired';
  const state =
    status === 'awaiting_approval'
      ? ('approval-requested' as const)
      : status === 'approved'
        ? ('approval-responded' as const)
        : denied
          ? ('output-denied' as const)
          : status === 'pending'
            ? ('input-available' as const)
            : ('output-available' as const);
  return {
    type: 'dynamic-tool' as const,
    toolName: operation.toolName,
    toolCallId: operation.operationId,
    state,
    input: operation.input ?? {},
    ...(state === 'output-available' || state === 'output-denied'
      ? { output: operation.output ?? null }
      : {}),
    ...(state === 'approval-requested' || state === 'approval-responded'
      ? {
          approval: {
            id: operation.operationId,
            ...(state === 'approval-responded'
              ? { approved: true as const }
              : {}),
            descriptor: operation,
          },
        }
      : {}),
  } as ChatUIMessage['parts'][number];
}

function findActiveRun(
  tree: ChatTree,
): Extract<ChatMessage, { role: 'assistant' }> | undefined {
  return tree.messages.find(
    (message): message is Extract<ChatMessage, { role: 'assistant' }> =>
      message.role === 'assistant' &&
      (message.status === 'queued' ||
        message.status === 'running' ||
        message.status === 'cancelling' ||
        message.status === 'awaiting_approval'),
  );
}

/**
 * After `import()`, assistant-ui treats the first host message update whose
 * path differs from the imported path as an import-path change; when that
 * update starts a run (Regenerate), it resets the head to the run's parent and
 * prunes the parent's children, deleting the sibling being regenerated.
 * Import with the head at the leaf's parent, then hand the leaf path back as an
 * ordinary host update, so that change is consumed while no run is starting.
 */
function importCanonicalTerminalRepository(
  thread: { import(repository: ExportedMessageRepository): void },
  repository: ExportedMessageRepository,
  setMessages: (messages: ChatUIMessage[]) => void,
): void {
  const entries = new Map(
    repository.messages.map((entry) => [entry.message.id, entry]),
  );
  const head =
    repository.headId === undefined || repository.headId === null
      ? undefined
      : entries.get(repository.headId);
  if (
    !head ||
    head.parentId === null ||
    repository.messages.some((entry) => entry.parentId === head.message.id)
  ) {
    thread.import(repository);
    return;
  }
  const path: ThreadMessage[] = [];
  for (
    let entry: (typeof repository.messages)[number] | undefined = head;
    entry;
    entry = entry.parentId === null ? undefined : entries.get(entry.parentId)
  )
    path.unshift(entry.message);
  thread.import({ ...repository, headId: head.parentId });
  setMessages(
    path.flatMap((message) => getExternalStoreMessages<ChatUIMessage>(message)),
  );
}

/**
 * Mid-run counterpart of the terminal reconcile's parentage repair: a
 * regenerate racing the leaf switch can stream the new answer appended
 * under the previous one — a flat `user→asst→asst` chain with no branch
 * navigator for the whole run. The canonical tree carries the active
 * run's node under the user turn, so reparent the streamed entry to it;
 * only when the canonical parent is part of the repository is the entry
 * never orphaned. Returns the input repository unchanged otherwise.
 */
export function repairActiveRunParentage(
  repository: ExportedMessageRepository,
  activeRun: Extract<ChatMessage, { role: 'assistant' }>,
): ExportedMessageRepository {
  const ids = new Set(repository.messages.map((entry) => entry.message.id));
  let changed = false;
  const messages = repository.messages.map((entry) => {
    if (entry.message.id !== activeRun.id) return entry;
    const parentId = activeRun.parentId;
    if (parentId === entry.parentId) return entry;
    if (parentId !== null && !ids.has(parentId)) return entry;
    changed = true;
    return { ...entry, parentId };
  });
  return changed ? { ...repository, messages } : repository;
}

export function reconcileCanonicalTerminalMessages(
  repository: ExportedMessageRepository,
  tree: ChatTree,
  userSelectedHeadId?: string | null,
  visibleMessagesBeforeStop?: readonly ThreadMessage[],
): ExportedMessageRepository {
  const canonicalMessages = new Map(
    tree.messages.map((message) => [message.id, message]),
  );
  const messages = repository.messages.map((entry) => {
    const canonical = canonicalMessages.get(entry.message.id);
    if (!canonical || canonical.role !== entry.message.role) return entry;

    if (canonical.role === 'user' && entry.message.role === 'user') {
      const message = fromThreadMessageLike(
        {
          ...entry.message,
          content: [
            { type: 'text', text: canonical.text },
            ...entry.message.content.filter((part) => part.type !== 'text'),
          ],
        },
        entry.message.id,
        { type: 'complete', reason: 'stop' },
      );
      bindExternalStoreMessage(message, toUIMessage(canonical));
      return {
        ...entry,
        message,
      };
    }

    if (canonical.role === 'assistant' && entry.message.role === 'assistant') {
      return {
        ...entry,
        message: toCanonicalAssistantMessage(entry.message, canonical),
      };
    }

    return entry;
  });
  const currentMessageIds = new Set(messages.map((entry) => entry.message.id));
  for (const visibleMessage of visibleMessagesBeforeStop ?? []) {
    const canonical = canonicalMessages.get(visibleMessage.id);
    if (
      visibleMessage.role !== 'assistant' ||
      !canonical ||
      canonical.role !== 'assistant' ||
      canonical.status === 'queued' ||
      canonical.status === 'running' ||
      canonical.status === 'cancelling' ||
      (visibleMessage.metadata.runId !== undefined &&
        visibleMessage.metadata.runId !== canonical.runId) ||
      (canonical.parentId !== null &&
        (!currentMessageIds.has(canonical.parentId) ||
          !canonicalMessages.has(canonical.parentId))) ||
      currentMessageIds.has(visibleMessage.id)
    ) {
      continue;
    }
    messages.push({
      parentId: canonical.parentId,
      message: toCanonicalAssistantMessage(visibleMessage, canonical),
    });
    currentMessageIds.add(visibleMessage.id);
  }
  // Canonical-complete: the export can race the finished run — the terminal
  // assistant reaches the canonical tree before it is merged into the flat
  // list, so neither the export nor visibleMessagesBeforeStop carries it.
  // Append every canonical terminal assistant whose parent landed in the
  // repository; a still-running or orphaned node stays out.
  for (const canonical of tree.messages) {
    if (
      canonical.role !== 'assistant' ||
      canonical.status === 'queued' ||
      canonical.status === 'running' ||
      canonical.status === 'cancelling' ||
      canonical.parentId === null ||
      !currentMessageIds.has(canonical.parentId) ||
      !canonicalMessages.has(canonical.parentId) ||
      currentMessageIds.has(canonical.id)
    ) {
      continue;
    }
    messages.push({
      parentId: canonical.parentId,
      message: toCanonicalAssistantMessage(
        fromThreadMessageLike(
          { role: 'assistant', content: [] },
          canonical.id,
          { type: 'complete', reason: 'stop' },
        ) as Extract<ThreadMessage, { role: 'assistant' }>,
        canonical,
      ),
    });
    currentMessageIds.add(canonical.id);
  }
  // The canonical tree's viewedLeaf is authoritative: POST .../regenerate
  // creates the new assistant sibling already selected server-side, so a
  // finished run always lands on it regardless of which leaf the UI raced
  // onto. The single override is a branch the user explicitly picked while
  // the run was in flight — their navigation is kept.
  const preferredHeadId = userSelectedHeadId ?? tree.viewedLeafId;
  const headId =
    preferredHeadId !== undefined &&
    preferredHeadId !== null &&
    currentMessageIds.has(preferredHeadId)
      ? preferredHeadId
      : repository.headId;
  // The stream side can parent a message to a stale leaf (a regenerated
  // sibling appended after the previous answer instead of beside it). The
  // canonical tree is authoritative — repair the parentage here, but only
  // when the canonical parent is part of the final repository so an entry
  // is never orphaned.
  const reconciledMessages = messages.map((entry) => {
    const canonical = canonicalMessages.get(entry.message.id);
    if (!canonical) return entry;
    const parentId = canonical.parentId;
    if (parentId !== null && !currentMessageIds.has(parentId)) return entry;
    return parentId === entry.parentId ? entry : { ...entry, parentId };
  });
  // Sibling order is canonical too: the stream can land a regenerated answer
  // before the previous sibling it raced (the flat list drops the old leaf
  // during reload), and a canonical re-append preserves that inverted entry
  // order. Refill each parent's child slots with the same entries sorted by
  // their position in tree.messages — a stable sort, so entries the tree
  // does not echo keep their relative order inside the group.
  const canonicalIndex = new Map(
    tree.messages.map((message, index) => [message.id, index] as const),
  );
  const slotsByParent = new Map<string | null, number[]>();
  reconciledMessages.forEach((entry, index) => {
    const slots = slotsByParent.get(entry.parentId);
    if (slots) {
      slots.push(index);
    } else {
      slotsByParent.set(entry.parentId, [index]);
    }
  });
  const orderedMessages = [...reconciledMessages];
  for (const slots of slotsByParent.values()) {
    const sorted = slots
      .map((index) => reconciledMessages[index]!)
      .sort(
        (a, b) =>
          (canonicalIndex.get(a.message.id) ?? Number.MAX_SAFE_INTEGER) -
          (canonicalIndex.get(b.message.id) ?? Number.MAX_SAFE_INTEGER),
      );
    slots.forEach((slot, position) => {
      orderedMessages[slot] = sorted[position]!;
    });
  }
  return {
    ...repository,
    ...(headId !== undefined ? { headId } : {}),
    messages: orderedMessages,
  };
}

function toCanonicalAssistantMessage(
  message: Extract<ThreadMessage, { role: 'assistant' }>,
  canonical: Extract<ChatMessage, { role: 'assistant' }>,
): ThreadMessage {
  const preservedContent = message.content.filter(
    (part) => part.type !== 'reasoning' && part.type !== 'text',
  );
  // Canonical ops are authoritative: rebuild tool rows from them when the
  // tree carries any, else keep whatever the stream produced.
  const operationContent =
    canonical.operations.length > 0
      ? canonical.operations.map((operation) => {
          const denied =
            operation.status === 'rejected' ||
            operation.status === 'dismissed' ||
            operation.status === 'expired';
          return {
            type: 'tool-call' as const,
            toolName: operation.toolName,
            toolCallId: operation.operationId,
            args: operation.input as never,
            argsText: JSON.stringify(operation.input ?? {}),
            ...(operation.status === 'awaiting_approval' ||
            operation.status === 'approved'
              ? {
                  approval: {
                    id: operation.operationId,
                    ...(operation.status === 'approved'
                      ? { approved: true as const }
                      : {}),
                  },
                }
              : {}),
            ...(denied
              ? {
                  result: { error: 'Tool approval denied' },
                  isError: true as const,
                }
              : operation.output !== undefined
                ? { result: operation.output }
                : {}),
          };
        })
      : preservedContent.filter((part) => part.type === 'tool-call');
  const citationContent = (canonical.citations ?? []).map((citation) => ({
    type: 'data' as const,
    name: 'citation',
    id: citation.citationId,
    data: citation,
  }));
  // Same treatment as citations: canonical applications are authoritative,
  // so a reloaded tree shows the applied-workflow indicator the live stream
  // produced (the elements iterate this content array, not toUIMessage's).
  const workflowAppliedContent = (canonical.workflowApplied ?? []).map(
    (applied, index) => ({
      type: 'data' as const,
      name: 'workflow-applied',
      id: applied.operationId ?? `workflow-applied-${index}`,
      data: applied,
    }),
  );
  const canonicalSubagentContent = (canonical.subagentActivity ?? []).map(
    (activity) => ({
      type: 'data' as const,
      name: 'subagent',
      id: activity.delegationId,
      data: activity,
    }),
  );
  // Terminal reconciliation can precede a late child terminal hook by a few
  // seconds. Until that delegation's canonical row exists, the already-seen
  // live frame is newer than nothing; canonical rows still replace it by id.
  const canonicalSubagentIds = new Set(
    (canonical.subagentActivity ?? []).map((activity) => activity.delegationId),
  );
  const unreconciledSubagentContent = preservedContent.filter((part) => {
    if (part.type !== 'data' || part.name !== 'subagent') return false;
    const delegationId = (part.data as { delegationId?: unknown }).delegationId;
    return (
      typeof delegationId === 'string' &&
      !canonicalSubagentIds.has(delegationId)
    );
  });
  const subagentContent = [
    ...canonicalSubagentContent,
    ...unreconciledSubagentContent,
  ];
  const canonicalDocumentWaitContent = (canonical.documentWait ?? []).map(
    (activity) => ({
      type: 'data' as const,
      name: 'document-wait',
      id: activity.operationId,
      data: activity,
    }),
  );
  const canonicalDocumentWaitIds = new Set(
    (canonical.documentWait ?? []).map((activity) => activity.operationId),
  );
  const unreconciledDocumentWaitContent = preservedContent.filter((part) => {
    if (part.type !== 'data' || part.name !== 'document-wait') return false;
    return (
      typeof part.id === 'string' && !canonicalDocumentWaitIds.has(part.id)
    );
  });
  const documentWaitContent = [
    ...canonicalDocumentWaitContent,
    ...unreconciledDocumentWaitContent,
  ];
  const searchActivityContent = (canonical.searchActivity ?? []).map(
    (activity) => ({
      type: 'data' as const,
      name: 'search-activity',
      id: activity.operationId,
      data: activity,
    }),
  );
  const webActivityContent = (canonical.webActivity ?? []).map((activity) => ({
    type: 'data' as const,
    name: 'query' in activity ? 'web-search' : 'web-read',
    id: activity.operationId,
    data: activity,
  }));
  const otherContent = preservedContent.filter(
    (part) =>
      part.type !== 'tool-call' &&
      !(part.type === 'data' && part.name === 'citation') &&
      !(part.type === 'data' && part.name === 'workflow-applied') &&
      !(part.type === 'data' && part.name === 'subagent') &&
      !(part.type === 'data' && part.name === 'document-wait') &&
      !(part.type === 'data' && part.name === 'search-activity') &&
      !(
        part.type === 'data' &&
        (part.name === 'web-search' || part.name === 'web-read')
      ),
  );
  // Records keep the streamed tool parts' positions: the canonical text's
  // paragraph boundaries stand in for the position field the wire lacks.
  const boundaries = splitTextSegments(canonical.text);
  const streamedOffsets = toolBoundaryOffsets(message.content);
  const opPositions =
    canonical.operations.length > 0
      ? canonical.operations.map((operation, index) => {
          const offset = streamedOffsets.byId.get(operation.operationId);
          return offset !== undefined
            ? segmentIndexForOffset(boundaries.ends, offset)
            : index;
        })
      : streamedOffsets.inOrder.map((offset) =>
          segmentIndexForOffset(boundaries.ends, offset),
        );
  const status =
    canonical.status === 'cancelled'
      ? { type: 'incomplete' as const, reason: 'cancelled' as const }
      : canonical.status === 'failed'
        ? { type: 'incomplete' as const, reason: 'error' as const }
        : { type: 'complete' as const, reason: 'stop' as const };
  const reconciled = fromThreadMessageLike(
    {
      ...message,
      content: [
        ...documentWaitContent,
        ...(canonical.reasoningSummary
          ? [
              {
                type: 'reasoning' as const,
                text: canonical.reasoningSummary,
              },
            ]
          : []),
        ...citationContent,
        ...workflowAppliedContent,
        ...subagentContent,
        ...interleaveOpsWithText<(typeof operationContent)[number]>(
          canonical.text,
          operationContent,
          opPositions,
        ),
        ...searchActivityContent,
        ...webActivityContent,
        ...otherContent,
      ],
      status,
      metadata: {
        ...message.metadata,
        custom: {
          ...message.metadata.custom,
          status: canonical.status,
          reasoningDurationMs: canonical.reasoningDurationMs,
          feedback: canonical.feedback,
          loadedFromServer: true,
        },
      },
    },
    message.id,
    status,
  );
  bindExternalStoreMessage(reconciled, toUIMessage(canonical));
  return reconciled;
}
