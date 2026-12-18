import { describe, expect, it } from 'vitest';
import {
  approvalIsActionable,
  initialTaskpaneState,
  reduceTaskpane,
  visibleWordQuickActions,
  type TaskpaneModel,
} from '../src/taskpane/state-machine.js';

const hash = 'a'.repeat(64);
const approval = {
  runId: '5f90d9c4-6228-46cf-b3e4-2e519fd1d501',
  operationId: '7d534f2d-3f72-4dfc-a3f3-37e51f94f6de',
  snapshotHash: hash,
  targetScope: 'One tracked paragraph · clause 9.2',
  proposedEdit:
    'Either party may terminate this Agreement by giving thirty (30) days notice.',
  rationale: 'Adds a mutual notice period and preserves payment.',
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  status: 'awaiting_approval' as const,
};

function signedIn(): TaskpaneModel {
  return reduceTaskpane(initialTaskpaneState(), {
    type: 'sign-in-succeeded',
    organizationName: 'Adnan & Rekan',
  });
}

describe('task-pane state machine', () => {
  it('walks signed-out through signing-in to the chat surface', () => {
    const signing = reduceTaskpane(initialTaskpaneState(), {
      type: 'sign-in-started',
    });
    expect(signing.state).toBe('signing-in');
    const complete = reduceTaskpane(signing, {
      type: 'sign-in-succeeded',
      organizationName: 'Adnan & Rekan',
    });
    expect(complete.state).toBe('chat-selection');
    expect(complete.organizationName).toBe('Adnan & Rekan');
  });

  it('returns to sign-in-error when handoff cancellation is reported', () => {
    const failed = reduceTaskpane(
      reduceTaskpane(initialTaskpaneState(), { type: 'sign-in-started' }),
      {
        type: 'sign-in-failed',
        message: 'The sign-in window was closed before completion.',
      },
    );
    expect(failed.state).toBe('sign-in-error');
    expect(failed.errorMessage).toContain('sign-in window was closed');
  });

  it('clears session, approval, and overlay state when the bearer is revoked', () => {
    const withApproval = reduceTaskpane(signedIn(), {
      type: 'approval-received',
      approval,
    });
    const revoked = reduceTaskpane(withApproval, { type: 'session-revoked' });
    expect(revoked.state).toBe('signed-out');
    expect(revoked.approval).toBeNull();
    expect(revoked.organizationName).toBeNull();
  });

  it('shows history and organization switcher as restorable surfaces', () => {
    const history = reduceTaskpane(signedIn(), { type: 'open-history' });
    expect(history.state).toBe('history');
    expect(reduceTaskpane(history, { type: 'close-overlay' }).state).toBe(
      'chat-selection',
    );
    const orgs = reduceTaskpane(signedIn(), { type: 'open-org-switcher' });
    expect(orgs.state).toBe('org-switcher');
    expect(reduceTaskpane(orgs, { type: 'close-overlay' }).state).toBe(
      'chat-selection',
    );
  });

  it('shows the upgrade state without clearing the document session', () => {
    const upgraded = reduceTaskpane(signedIn(), {
      type: 'upgrade-required',
      minimumVersion: '0.2.0',
    });
    expect(upgraded.state).toBe('version-upgrade');
    expect(upgraded.minimumVersion).toBe('0.2.0');
  });

  it('moves an actionable approval into primary and fallback confirmations', () => {
    const pending = reduceTaskpane(signedIn(), {
      type: 'approval-received',
      approval,
    });
    expect(pending.state).toBe('approval-card');
    expect(
      reduceTaskpane(pending, {
        type: 'insertion-applied',
        method: 'ooxml_attributed',
      }).state,
    ).toBe('applied-confirmation');
    expect(
      reduceTaskpane(pending, {
        type: 'insertion-applied',
        method: 'office_js_fallback',
      }).state,
    ).toBe('applied-fallback');
  });

  it('ignores stream-replayed approval frames for an already-consumed operation', () => {
    const pending = reduceTaskpane(signedIn(), {
      type: 'approval-received',
      approval,
    });
    const applied = reduceTaskpane(pending, {
      type: 'insertion-applied',
      method: 'ooxml_attributed',
    });
    expect(applied.state).toBe('applied-confirmation');
    // SSE reconnect replay redelivers the original operation frame after the
    // decision is consumed — the confirmation must never regress.
    const replayed = reduceTaskpane(applied, {
      type: 'approval-received',
      approval,
    });
    expect(replayed.state).toBe('applied-confirmation');
    const fallback = reduceTaskpane(pending, {
      type: 'insertion-applied',
      method: 'office_js_fallback',
    });
    expect(
      reduceTaskpane(fallback, { type: 'approval-received', approval }).state,
    ).toBe('applied-fallback');
    // A genuinely new proposal is a different operation and still surfaces.
    const fresh = reduceTaskpane(applied, {
      type: 'approval-received',
      approval: {
        ...approval,
        operationId: 'aaaaaaaa-3f72-4dfc-a3f3-37e51f94f6de',
      },
    });
    expect(fresh.state).toBe('approval-card');
  });

  it('never treats pending, hashless, expired, or decided approvals as insertable', () => {
    expect(approvalIsActionable(approval)).toBe(true);
    expect(approvalIsActionable({ ...approval, status: 'pending' })).toBe(
      false,
    );
    expect(approvalIsActionable({ ...approval, snapshotHash: '' })).toBe(false);
    expect(
      approvalIsActionable({
        ...approval,
        expiresAt: new Date(Date.now() - 1).toISOString(),
      }),
    ).toBe(false);
    expect(approvalIsActionable({ ...approval, status: 'approved' })).toBe(
      false,
    );
  });

  it('stores server-supplied quick-action metadata without inventing actions', () => {
    const loaded = reduceTaskpane(signedIn(), {
      type: 'quick-actions-loaded',
      quickActions: [
        {
          id: 'q1',
          label: 'Review clause',
          prompt: 'Review',
          surfaces: ['word'],
        },
      ],
    });
    expect(loaded.quickActions).toHaveLength(1);
    expect(loaded.state).toBe('chat-selection');
  });

  it('renders only server-supplied quick actions whose surface includes word', () => {
    const actions = visibleWordQuickActions([
      { id: '1', label: 'Review clause', prompt: 'Review', surfaces: ['word'] },
      { id: '2', label: 'Web only', prompt: 'Web', surfaces: ['chat'] },
      {
        id: '3',
        label: 'Shared',
        prompt: 'Shared',
        surfaces: ['chat', 'word'],
      },
    ]);
    expect(actions.map((action) => action.id)).toEqual(['1', '3']);
  });
});
