/* eslint-disable @typescript-eslint/no-explicit-any */
import { useMemo, useReducer } from 'react';
import { createApiClient, type AddinApiClient } from '../auth/api-client.js';
import { createHandoffFlow, type HandoffDialog } from '../auth/handoff-flow.js';
import { createTokenStore } from '../auth/token-store.js';
import { loadRuntimeConfig } from '../config/runtime-config.js';
import {
  captureTrackedParagraphTarget,
  type TrackedHost,
} from '../office/tracked-target.js';
import { ADDIN_BUILD_VERSION } from '../version.js';
import {
  initialTaskpaneState,
  reduceTaskpane,
  type QuickAction,
  type TaskpaneModel,
} from './state-machine.js';
import { TaskpaneView } from './view.js';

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
    headers: { 'content-type': 'application/json' },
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
  const services = useMemo(
    () => ({ client: null as AddinApiClient | null }),
    [],
  );

  async function refreshQuickActions() {
    if (!services.client) return;
    const result = await services.client.request(
      'GET',
      '/api/quick-actions',
      undefined,
    );
    const items = Array.isArray((result.body as any)?.items)
      ? ((result.body as any).items as any[])
      : [];
    const quickActions = items
      .filter((item) => item.enabled)
      .map((item) => ({
        id: item.id,
        label: item.name,
        prompt: item.prompt ?? item.workflowTitle,
        surfaces: Array.isArray(item.surfaces) ? item.surfaces : ['word'],
      }));
    dispatch({
      type: 'sign-in-succeeded',
      organizationName: model.organizationName ?? 'Workspace',
    });
    void quickActions;
  }

  async function signIn() {
    dispatch({ type: 'sign-in-started' });
    try {
      const config = await loadRuntimeConfig(window.location.origin);
      const store = createTokenStore(window.sessionStorage);
      services.client = createApiClient({ baseUrl: config.webOrigin, store });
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
    if (!services.client) return;
    const host = createBrowserTrackedHost();
    const target = await captureTrackedParagraphTarget(host).catch(() => null);
    const context = {
      selection: target?.text ?? '',
      neighboringContext: '',
      documentFingerprint: target?.fingerprint ?? 'no-selection',
    };
    const result = await services.client.request(
      'POST',
      '/api/word-addin/chat',
      {
        message: prompt,
        context,
        userMessageId: uuid(),
        requestId: uuid(),
      },
    );
    if (result.status === 401) dispatch({ type: 'session-revoked' });
  }

  const handlers = {
    onSignIn: () => void signIn(),
    onOpenHistory: () => dispatch({ type: 'open-history' }),
    onOpenOrgSwitcher: () => dispatch({ type: 'open-org-switcher' }),
    onCloseOverlay: () => dispatch({ type: 'close-overlay' }),
    onSignOut: () => dispatch({ type: 'session-revoked' }),
    onApprove: () => undefined,
    onReject: () => undefined,
    onQuickAction: (action: QuickAction) => {
      hook?.onQuickAction?.(action);
      void invokePrompt(action.prompt);
    },
    onUpdateInstructions: () => undefined,
  };
  return <TaskpaneView model={model} handlers={handlers} />;
}
