export type TaskpaneState =
  | 'signed-out'
  | 'signing-in'
  | 'sign-in-error'
  | 'chat-selection'
  | 'approval-card'
  | 'applied-confirmation'
  | 'applied-fallback'
  | 'history'
  | 'org-switcher'
  | 'version-upgrade';

export interface ApprovalView {
  runId: string;
  operationId: string;
  snapshotHash: string;
  targetScope: string;
  proposedEdit: string;
  rationale: string;
  expiresAt: string;
  status: 'pending' | 'awaiting_approval' | 'approved' | 'rejected' | 'expired';
}

export interface QuickAction {
  id: string;
  label: string;
  prompt: string;
  surfaces: string[];
}

export interface SelectionView {
  label: string;
  text: string;
  characters: number;
}

export interface TaskpaneModel {
  state: TaskpaneState;
  organizationName: string | null;
  errorMessage: string | null;
  minimumVersion: string | null;
  approval: ApprovalView | null;
  quickActions: QuickAction[];
  messages: unknown[];
  selection: SelectionView | null;
}

export type TaskpaneEvent =
  | { type: 'sign-in-started' }
  | { type: 'sign-in-succeeded'; organizationName: string }
  | { type: 'sign-in-failed'; message: string }
  | { type: 'session-revoked' }
  | { type: 'open-history' }
  | { type: 'open-org-switcher' }
  | { type: 'close-overlay' }
  | { type: 'upgrade-required'; minimumVersion: string }
  | { type: 'approval-received'; approval: ApprovalView }
  | { type: 'quick-actions-loaded'; quickActions: QuickAction[] }
  | {
      type: 'insertion-applied';
      method: 'ooxml_attributed' | 'office_js_fallback';
    };

export function initialTaskpaneState(): TaskpaneModel {
  return {
    state: 'signed-out',
    organizationName: null,
    errorMessage: null,
    minimumVersion: null,
    approval: null,
    quickActions: [],
    messages: [],
    selection: null,
  };
}

export function reduceTaskpane(
  model: TaskpaneModel,
  event: TaskpaneEvent,
): TaskpaneModel {
  switch (event.type) {
    case 'sign-in-started':
      return { ...model, state: 'signing-in', errorMessage: null };
    case 'sign-in-succeeded':
      return {
        ...model,
        state: 'chat-selection',
        organizationName: event.organizationName,
        errorMessage: null,
      };
    case 'sign-in-failed':
      return { ...model, state: 'sign-in-error', errorMessage: event.message };
    case 'session-revoked':
      return {
        ...initialTaskpaneState(),
        quickActions: model.quickActions,
        selection: null,
      };
    case 'open-history':
      return { ...model, state: 'history' };
    case 'open-org-switcher':
      return { ...model, state: 'org-switcher' };
    case 'close-overlay':
      return model.approval
        ? { ...model, state: 'approval-card' }
        : { ...model, state: 'chat-selection' };
    case 'upgrade-required':
      return {
        ...model,
        state: 'version-upgrade',
        minimumVersion: event.minimumVersion,
      };
    case 'approval-received':
      // SSE reconnect replay redelivers the original operation frame after
      // its decision is already consumed. A terminal insertion confirmation
      // must never regress for the same operation; a genuinely new proposal
      // always carries a fresh operation id and still surfaces.
      if (
        (model.state === 'applied-confirmation' ||
          model.state === 'applied-fallback') &&
        model.approval?.operationId === event.approval.operationId
      )
        return model;
      return { ...model, state: 'approval-card', approval: event.approval };
    case 'quick-actions-loaded':
      return { ...model, quickActions: event.quickActions };
    case 'insertion-applied':
      return {
        ...model,
        state:
          event.method === 'ooxml_attributed'
            ? 'applied-confirmation'
            : 'applied-fallback',
      };
  }
}

export function approvalIsActionable(approval: ApprovalView): boolean {
  return (
    approval.status === 'awaiting_approval' &&
    /^[0-9a-f]{64}$/i.test(approval.snapshotHash) &&
    Date.parse(approval.expiresAt) > Date.now()
  );
}

export function visibleWordQuickActions(actions: QuickAction[]): QuickAction[] {
  return actions.filter((action) => action.surfaces.includes('word'));
}
