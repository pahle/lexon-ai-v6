/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useReducer, useRef } from 'react';
import { createApiClient, type AddinApiClient } from '../auth/api-client.js';
import { createHandoffFlow, type HandoffDialog } from '../auth/handoff-flow.js';
import { createTokenStore, type AddinTokenStore } from '../auth/token-store.js';
import { readEventStream } from '../auth/sse-reader.js';
import { loadRuntimeConfig } from '../config/runtime-config.js';
import {
  captureTrackedParagraphTarget,
  insertSuggestionIntoTrackedTarget,
  releaseTrackedParagraphTarget,
  type TrackedHost,
  type TrackedParagraphTarget,
} from '../office/tracked-target.js';
import { ADDIN_BUILD_VERSION } from '../version.js';
import {
  initialTaskpaneState,
  reduceTaskpane,
  type QuickAction,
  type TaskpaneModel,
} from './state-machine.js';
import { TaskpaneView } from './view.js';
import { quickActionsFromWordResponse } from './quick-actions.js';
import {
  approvalFromRunEvent,
  createWordRunOrchestrator,
} from './run-orchestrator.js';

export interface TaskpaneTestHook {
  model?: Partial<TaskpaneModel>;
  onQuickAction?: (action: QuickAction) => void;
}

declare global {
  interface Window {
    __LEXON_ADDIN_TEST_HOOK__?: TaskpaneTestHook;
  }
}

function createOfficeDialog(): HandoffDialog {
  let active: {
    close(): void;
    addEventHandler(event: unknown, handler: (args: any) => void): void;
  } | null = null;
  return {
    dialogOriginSupported:
      typeof Office !== 'undefined' &&
      !!Office.context?.requirements?.isSetSupported?.('DialogApi', '1.1'),
    open(url, onMessage, onClose) {
      Office.context.ui.displayDialogAsync(
        url,
        { height: 60, width: 40 },
        (result: any) => {
          if (result.status !== Office.AsyncResultStatus.Succeeded) {
            onClose();
            return;
          }
          const dialog = result.value;
          active = dialog;
          dialog.addEventHandler(
            Office.EventType.DialogMessageReceived,
            onMessage,
          );
          dialog.addEventHandler(Office.EventType.DialogEventReceived, onClose);
        },
      );
    },
    close() {
      active?.close();
      active = null;
    },
  };
}

export function createBrowserTrackedHost(): TrackedHost {
  return {
    run: (operation) => Word.run(operation as any),
    runWithObject: (object, operation) =>
      (Word.run as any)(object as OfficeExtension.ClientObject, operation),
    isSetSupported: (name, version) =>
      Office.context.requirements.isSetSupported(name, version),
  };
}

async function exchangeTicket(
  webOrigin: string,
  input: { ticket: string; state: string },
) {
  const response = await fetch(`${webOrigin}/api/word-addin/exchange`, {
    method: 'POST',
    credentials: 'omit',
    headers: {
      'content-type': 'application/json',
      'x-lexon-addin-version': ADDIN_BUILD_VERSION,
    },
    body: JSON.stringify({ ...input, addinVersion: ADDIN_BUILD_VERSION }),
  });
  if (!response.ok) throw new Error('Sign-in exchange failed.');
  return response.json();
}

function uuid(): string {
  return crypto.randomUUID();
}

export function TaskpaneController() {
  const hook = window.__LEXON_ADDIN_TEST_HOOK__;
  const [model, dispatch] = useReducer(
    reduceTaskpane,
    undefined,
    () => ({ ...initialTaskpaneState(), ...hook?.model }) as TaskpaneModel,
  );
  const services = useRef({
    client: null as AddinApiClient | null,
    store: null as AddinTokenStore | null,
    webOrigin: null as string | null,
    target: null as TrackedParagraphTarget | null,
    streamAbort: null as AbortController | null,
    orchestrator: null as ReturnType<typeof createWordRunOrchestrator> | null,
  });

  const restoration = useRef(false);
  useEffect(() => {
    if (restoration.current) return;
    restoration.current = true;
    void restoreSession();
  }, []);

  function configureSession(webOrigin: string) {
    const store = createTokenStore(window.sessionStorage);
    const client = createApiClient({ baseUrl: webOrigin, store });
    const host = createBrowserTrackedHost();
    services.current = {
      ...services.current,
      client,
      store,
      webOrigin,
      orchestrator: createWordRunOrchestrator({
        client,
        insert: (target, input) =>
          insertSuggestionIntoTrackedTarget(
            host,
            target as TrackedParagraphTarget,
            input,
          ),
        release: (target) =>
          releaseTrackedParagraphTarget(host, target as TrackedParagraphTarget),
        emit: (event) => {
          if (event.type === 'insertion-applied') {
            dispatch({
              type: 'insertion-applied',
              method: event.method as 'ooxml_attributed' | 'office_js_fallback',
            });
          }
        },
      }),
    };
  }

  function upgradeRequired(result: { status: number; body: unknown }): boolean {
    const code = (result.body as { error?: { code?: string } } | null)?.error
      ?.code;
    if (result.status === 426 || code === 'addin_upgrade_required') {
      const minimum = (
        result.body as { error?: { minimumVersion?: string } } | null
      )?.error?.minimumVersion;
      dispatch({
        type: 'upgrade-required',
        minimumVersion: minimum ?? '0.1.0',
      });
      return true;
    }
    return false;
  }

  async function refreshQuickActions() {
    if (!services.current.client) return;
    const result = await services.current.client.request(
      'GET',
      '/api/word-addin/quick-actions',
      undefined,
    );
    if (upgradeRequired(result) || result.status !== 200) return;
    dispatch({
      type: 'quick-actions-loaded',
      quickActions: quickActionsFromWordResponse(result.body),
    });
  }

  async function restoreSession() {
    if (hook?.model) return;
    try {
      const config = await loadRuntimeConfig(window.location.origin);
      configureSession(config.webOrigin);
      if (!services.current.store?.refresh() || !services.current.client)
        return;
      const result = await services.current.client.request(
        'GET',
        '/api/word-addin/quick-actions',
        undefined,
      );
      if (upgradeRequired(result)) return;
      if (result.status !== 200) return;
      dispatch({ type: 'sign-in-succeeded', organizationName: 'Workspace' });
      dispatch({
        type: 'quick-actions-loaded',
        quickActions: quickActionsFromWordResponse(result.body),
      });
    } catch {
      // Restoration is opportunistic; an unreachable network leaves the exact
      // signed-out state rather than a false authenticated shell.
    }
  }

  function watchRun(runId: string) {
    const store = services.current.store;
    const webOrigin = services.current.webOrigin;
    if (!store?.bearer() || !webOrigin) return;
    services.current.streamAbort?.abort();
    const abort = new AbortController();
    services.current.streamAbort = abort;
    void readEventStream({
      url: `${webOrigin}/api/runs/${runId}/events`,
      bearerToken: store.bearer()!,
      signal: abort.signal,
      reconnectDelayMs: 250,
      onFrame(frame) {
        try {
          const event = JSON.parse(frame.data) as Record<string, unknown>;
          const approval = approvalFromRunEvent(event, runId);
          if (approval) dispatch({ type: 'approval-received', approval });
          if (event.type === 'error' && event.errorCode === 'AI_ACCESS_REVOKED')
            dispatch({ type: 'session-revoked' });
        } catch {
          // Malformed stream data is ignored; replay/checkpoint recovery owns correctness.
        }
      },
      isTerminal(frame) {
        try {
          const event = JSON.parse(frame.data) as { type?: string };
          return event.type === 'finish' || event.type === 'error';
        } catch {
          return false;
        }
      },
    }).catch((error: unknown) => {
      if (
        (error as { status?: number }).status === 401 ||
        (error as { status?: number }).status === 403
      )
        dispatch({ type: 'session-revoked' });
    });
  }

  async function signIn() {
    dispatch({ type: 'sign-in-started' });
    try {
      const config = await loadRuntimeConfig(window.location.origin);
      configureSession(config.webOrigin);
      const store = services.current.store!;
      const flow = createHandoffFlow({
        dialog: createOfficeDialog(),
        webOrigin: config.webOrigin,
        addinOrigin: window.location.origin,
        exchange: (input) => exchangeTicket(config.webOrigin, input),
      });
      const session = await flow.begin();
      store.setSession(session);
      dispatch({ type: 'sign-in-succeeded', organizationName: 'Workspace' });
      await refreshQuickActions();
    } catch (error) {
      dispatch({
        type: 'sign-in-failed',
        message:
          (error as { code?: string })?.code === 'ADDIN_HANDOFF_CANCELLED'
            ? 'The sign-in window was closed before completion. Your document was not shared with Lexon.'
            : 'Sign-in could not be completed. Your document was not shared with Lexon.',
      });
    }
  }

  async function invokePrompt(prompt: string) {
    if (!services.current.client) return;
    const host = createBrowserTrackedHost();
    const target = await captureTrackedParagraphTarget(host).catch(() => null);
    services.current.target = target;
    const context = {
      selection: target?.text ?? '',
      neighboringContext: '',
      documentFingerprint: target?.fingerprint ?? 'no-selection',
    };
    const result = await services.current.client.request(
      'POST',
      '/api/word-addin/chat',
      {
        message: prompt,
        context,
        insertionIntent: target
          ? { targetScope: 'paragraph', summary: 'One tracked paragraph' }
          : undefined,
        userMessageId: uuid(),
        requestId: uuid(),
      },
    );
    if (upgradeRequired(result)) return;
    if (result.status === 401) {
      dispatch({ type: 'session-revoked' });
      return;
    }
    const body = result.body as { runId?: string } | null;
    if (result.status === 201 && typeof body?.runId === 'string')
      watchRun(body.runId);
  }

  async function approve() {
    if (
      !model.approval ||
      !services.current.orchestrator ||
      !services.current.target
    )
      return;
    try {
      await services.current.orchestrator.approve(
        model.approval,
        services.current.target,
      );
      services.current.target = null;
    } catch {
      // The fail-closed outcome is already reported; the approval card remains visible.
    }
  }

  async function reject() {
    if (
      !model.approval ||
      !services.current.orchestrator ||
      !services.current.target
    )
      return;
    await services.current.orchestrator.reject(
      model.approval,
      services.current.target,
    );
    services.current.target = null;
    dispatch({ type: 'close-overlay' });
  }

  async function signOut() {
    const client = services.current.client;
    const refresh = services.current.store?.refresh();
    if (client && refresh)
      await client
        .request('POST', '/api/word-addin/sign-out', { refreshToken: refresh })
        .catch(() => undefined);
    services.current.streamAbort?.abort();
    services.current.store?.clear();
    dispatch({ type: 'session-revoked' });
  }

  const handlers = {
    onSignIn: () => void signIn(),
    onOpenHistory: () => dispatch({ type: 'open-history' }),
    onOpenOrgSwitcher: () => dispatch({ type: 'open-org-switcher' }),
    onCloseOverlay: () => dispatch({ type: 'close-overlay' }),
    onSignOut: () => void signOut(),
    onApprove: () => void approve(),
    onReject: () => void reject(),
    onQuickAction: (action: QuickAction) => {
      hook?.onQuickAction?.(action);
      void invokePrompt(action.prompt);
    },
    onSendMessage: (message: string) => void invokePrompt(message),
    onUpdateInstructions: () => undefined,
  };
  return <TaskpaneView model={model} handlers={handlers} />;
}
