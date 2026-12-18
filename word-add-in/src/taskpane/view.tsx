import { useLayoutEffect, useRef, type MouseEvent } from 'react';
import {
  approvalIsActionable,
  visibleWordQuickActions,
  type QuickAction,
  type TaskpaneModel,
} from './state-machine.js';
import { R32_TEMPLATES } from './templates.js';
import { ADDIN_BUILD_VERSION } from '../version.js';

export interface TaskpaneHandlers {
  onSignIn?: () => void;
  onOpenHistory?: () => void;
  onOpenOrgSwitcher?: () => void;
  onCloseOverlay?: () => void;
  onApprove?: () => void;
  onReject?: () => void;
  onSignOut?: () => void;
  onQuickAction?: (action: QuickAction) => void;
  onSendMessage?: (message: string) => void;
  onUpdateInstructions?: () => void;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function replaceTagContents(
  html: string,
  className: string,
  value: string,
): string {
  return html.replace(
    new RegExp(`(<div class="${className}">)[\\s\\S]*?(</div>)`),
    `$1${escapeHtml(value)}$2`,
  );
}

function renderTemplate(model: TaskpaneModel): string {
  let html = (R32_TEMPLATES[model.state] ?? R32_TEMPLATES['signed-out'])!;
  if (model.errorMessage) {
    html = html.replace(
      /(<div class="err" role="alert">[\s\S]*?<span>)[\s\S]*?(<\/span>)/,
      `$1${escapeHtml(model.errorMessage)}$2`,
    );
  }
  if (model.organizationName) {
    html = html
      .replaceAll('Adnan &amp; Rekan', escapeHtml(model.organizationName))
      .replaceAll(
        'Organization: Kantor Hukum Adnan &amp; Rekan',
        `Organization: ${escapeHtml(model.organizationName)}`,
      );
  }
  if (model.selection) {
    html = html
      .replace('Selection · clause 9.2', escapeHtml(model.selection.label))
      .replace(
        '"Either party may terminate this Agreement at any time by written notice, without compensation to the other party…"',
        escapeHtml(model.selection.text),
      )
      .replace(
        '412 of 32,000 characters',
        `${model.selection.characters} of 32,000 characters`,
      );
  }
  if (model.approval) {
    html = html.replace(
      /(<span class="scopechip">[\s\S]*?<\/svg>)[\s\S]*?(<\/span>)/,
      `$1${escapeHtml(model.approval.targetScope)}$2`,
    );
    html = replaceTagContents(html, 'diff', model.approval.proposedEdit);
    html = html.replace(
      /(<div class="sec"><span class="k">Why<\/span><span class="v">)[\s\S]*?(<\/span><\/div>)/,
      `$1${escapeHtml(model.approval.rationale)}$2`,
    );
    const ms = Date.parse(model.approval.expiresAt) - Date.now();
    const total = Math.max(0, Math.floor(ms / 1000));
    const mm = String(Math.floor(total / 60)).padStart(2, '0');
    const ss = String(total % 60).padStart(2, '0');
    html = html.replace('<b>14:32</b>', `<b>${mm}:${ss}</b>`);
    if (!approvalIsActionable(model.approval)) {
      html = html.replace(
        '<button class="btn primary">Approve &amp; insert</button>',
        '<button class="btn primary" disabled>Approve &amp; insert</button>',
      );
    }
  }
  if (model.state === 'version-upgrade') {
    html = html.replace(
      'Add-in 0.1.0 · requires server contract v1',
      `Add-in ${ADDIN_BUILD_VERSION} · requires server contract v1`,
    );
  }
  if (model.state === 'chat-selection') {
    const actions = visibleWordQuickActions(model.quickActions);
    if (actions.length > 0) {
      const row = `<div class="qarow" aria-label="Quick actions">${actions
        .map(
          (action) =>
            `<button class="qa" type="button" data-quick-action="${escapeHtml(action.id)}">${escapeHtml(action.label)}</button>`,
        )
        .join('')}</div>`;
      html = html.replace(
        '<div class="composer">',
        `${row}<div class="composer">`,
      );
    }
  }
  return `<h1 class="sr">Lexon Word add-in — ${model.state.replaceAll('-', ' ')}</h1>${html}`;
}

function buttonAction(
  model: TaskpaneModel,
  button: HTMLButtonElement,
  handlers: TaskpaneHandlers,
): void {
  const quickId = button.dataset.quickAction;
  if (quickId) {
    const action = visibleWordQuickActions(model.quickActions).find(
      (candidate) => candidate.id === quickId,
    );
    if (action) handlers.onQuickAction?.(action);
    return;
  }
  const label = button.textContent?.trim() ?? '';
  if (
    label === 'Sign in' ||
    label === 'Try again' ||
    label === 'Reopen sign-in window'
  )
    handlers.onSignIn?.();
  else if (button.getAttribute('aria-label') === 'History')
    handlers.onOpenHistory?.();
  else if (button.classList.contains('orgchip')) {
    if (model.state === 'org-switcher') handlers.onCloseOverlay?.();
    else handlers.onOpenOrgSwitcher?.();
  } else if (button.getAttribute('aria-label') === 'Close history')
    handlers.onCloseOverlay?.();
  else if (label === 'Reject') handlers.onReject?.();
  else if (label === 'Approve & insert') handlers.onApprove?.();
  else if (label === 'Sign out of Lexon') handlers.onSignOut?.();
  else if (label === 'Update instructions') handlers.onUpdateInstructions?.();
}

export function TaskpaneView({
  model,
  handlers,
}: {
  model: TaskpaneModel;
  handlers: TaskpaneHandlers;
}) {
  const html = renderTemplate(model);
  const sectionRef = useRef<HTMLElement | null>(null);
  const composerDraft = useRef('');
  // The production templates are intentionally static HTML inside one React
  // shell. Preserve the user's uncontrolled composer text when unrelated
  // session/quick-action/approval state replaces that HTML; otherwise a slow
  // network update can erase a message immediately before Send reads it.
  useLayoutEffect(() => {
    const textarea = sectionRef.current?.querySelector('textarea');
    if (
      textarea instanceof HTMLTextAreaElement &&
      textarea.value !== composerDraft.current
    )
      textarea.value = composerDraft.current;
  });
  function composerMessage(section: HTMLElement): string {
    const textarea = section.querySelector('textarea');
    return textarea instanceof HTMLTextAreaElement ? textarea.value.trim() : '';
  }
  function sendComposer(section: HTMLElement) {
    const message = composerMessage(section);
    if (model.state === 'chat-selection' && message)
      handlers.onSendMessage?.(message);
  }
  function onClick(event: MouseEvent<HTMLElement>) {
    const button = (event.target as Element).closest('button');
    if (!button || button.hasAttribute('disabled')) return;
    if (button.getAttribute('aria-label') === 'Send') {
      sendComposer(event.currentTarget);
      return;
    }
    buttonAction(model, button as HTMLButtonElement, handlers);
  }
  function onInput(event: React.FormEvent<HTMLElement>) {
    if (event.target instanceof HTMLTextAreaElement)
      composerDraft.current = event.target.value;
  }
  function onKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (
      event.target instanceof HTMLTextAreaElement &&
      event.key === 'Enter' &&
      (event.metaKey || event.ctrlKey)
    ) {
      event.preventDefault();
      sendComposer(event.currentTarget);
    }
  }
  return (
    <section
      className="pane on"
      data-state={model.state}
      id={model.state}
      aria-label={model.state.replaceAll('-', ' ')}
      role="main"
      ref={sectionRef}
      onInput={onInput}
      onClick={onClick}
      onKeyDown={onKeyDown}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
