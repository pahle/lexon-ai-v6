import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DocumentEditDecisionCard } from '../src/components/chat/document-edit-card';
import { EditDocumentApprovalFields } from '../src/components/chat/edit-document-approval';
import { render, settle } from './render';

const anchor = {
  v: 1 as const,
  partName: '/word/document.xml',
  revisions: [
    {
      kind: 'insert' as const,
      id: '12',
      author: 'Lexon AI (on behalf of Andi Wijaya)',
      date: '2026-12-16T09:31:00.000Z',
      startParagraphId: 'p1',
      startOffset: 4,
      endParagraphId: 'p1',
      endOffset: 24,
    },
  ],
};

const edit = {
  editId: '11111111-1111-4111-8111-111111111111',
  status: 'pending' as const,
  reasonSummary: 'Align the warranty wording with the approved term sheet.',
  revisionAnchor: anchor,
  decidedByUserId: null,
  decidedAt: null,
  createdAt: '2026-12-16T09:31:00.000Z',
  sourceVersionId: '22222222-2222-4222-8222-222222222222',
  resultVersionId: '33333333-3333-4333-8333-333333333333',
  runId: '44444444-4444-4444-8444-444444444444',
};

describe('EditDocumentApprovalFields', () => {
  it('renders bounded proposal metadata without substitution document content', async () => {
    {
      const view = await render(
        <EditDocumentApprovalFields
          input={{
            documentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            versionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            substitutions: [
              {
                find: 'SECRET WARRANTY TEXT',
                replace: 'REPLACEMENT TEXT',
                contextBefore: 'SECRET CONTEXT',
                contextAfter: 'SECRET CONTEXT AFTER',
                reason: 'Align the warranty wording.',
              },
            ],
          }}
        />,
      );
      const text = view.container.textContent ?? '';
      expect(text).toContain('1 bounded replacement');
      expect(text).toContain('Align the warranty wording.');
      expect(text).not.toContain('SECRET WARRANTY TEXT');
      expect(text).not.toContain('REPLACEMENT TEXT');
      expect(text).not.toContain('SECRET CONTEXT');
      await view.unmount();
    }
  });

  it('does not write proposal or document content to console output', async () => {
    const error = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const view = await render(
      <EditDocumentApprovalFields
        input={{
          versionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          substitutions: [
            {
              find: 'SECRET WARRANTY TEXT',
              replace: 'REPLACEMENT TEXT',
              reason: 'Align the warranty wording.',
            },
          ],
        }}
      />,
    );
    await settle();
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    await view.unmount();
    error.mockRestore();
    warn.mockRestore();
    log.mockRestore();
  });
});

describe('DocumentEditDecisionCard', () => {
  it('renders a pending card with jump and idempotent decision buttons', async () => {
    const onDecide = vi.fn(async () => undefined);
    const onJump = vi.fn();
    const view = await render(
      <DocumentEditDecisionCard
        edit={edit}
        onDecide={onDecide}
        onJump={onJump}
      />,
    );
    expect(view.container.textContent).toContain(
      'Document edit ready for review',
    );
    expect(view.container.textContent).toContain('Pending');
    expect(view.container.textContent).toContain('1 revision');
    const jump = [...view.container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Open document at revision'),
    )!;
    await act(async () => {
      jump.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onJump).toHaveBeenCalledWith(anchor);
    const accept = [...view.container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Accept edit',
    )!;
    await act(async () => {
      accept.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settle();
    expect(accept.disabled).toBe(true);
    await act(async () => {
      accept.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settle();
    expect(onDecide).toHaveBeenCalledTimes(1);
    expect(onDecide).toHaveBeenCalledWith(edit.editId, 'accept');
    await view.unmount();
  });

  it('renders terminal statuses without decision buttons', async () => {
    for (const status of ['accepted', 'rejected', 'stale'] as const) {
      const view = await render(
        <DocumentEditDecisionCard
          edit={{ ...edit, status }}
          onDecide={vi.fn()}
          onJump={vi.fn()}
        />,
      );
      expect(view.container.textContent).toContain(
        status[0]!.toUpperCase() + status.slice(1),
      );
      expect(view.container.textContent).not.toContain('Accept edit');
      expect(view.container.textContent).not.toContain('Reject edit');
      await view.unmount();
    }
  });

  it('uses failure copy that cannot leak document content', async () => {
    const onDecide = vi.fn(async () => {
      throw new Error('SECRET WARRANTY TEXT appeared in a server exception');
    });
    const view = await render(
      <DocumentEditDecisionCard
        edit={edit}
        onDecide={onDecide}
        onJump={vi.fn()}
      />,
    );
    const reject = [...view.container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Reject edit',
    )!;
    await act(async () => {
      reject.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settle();
    expect(view.container.textContent).toContain(
      'The edit decision could not be saved. Try again.',
    );
    expect(view.container.textContent).not.toContain('SECRET WARRANTY TEXT');
    await view.unmount();
  });
});
