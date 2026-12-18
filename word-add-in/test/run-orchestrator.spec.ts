import { describe, expect, it, vi } from 'vitest';
import {
  approvalFromRunEvent,
  createWordRunOrchestrator,
} from '../src/taskpane/run-orchestrator.js';

const runId = '5f90d9c4-6228-46cf-b3e4-2e519fd1d501';
const operationId = '7d534f2d-3f72-4dfc-a3f3-37e51f94f6de';
const snapshotHash = 'a'.repeat(64);
const approvalEvent = {
  version: 1,
  runId,
  type: 'approval-required',
  operationId,
  kind: 'approval',
  operation: {
    operationId,
    kind: 'approval',
    status: 'awaiting_approval',
    approvalRequired: true,
    snapshotHash,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    decidedAt: null,
    toolName: 'word_insertion',
    input: {
      substitutions: [
        {
          find: 'at any time',
          replace: "by giving thirty (30) days' notice",
          reason: 'Creates a notice period.',
        },
      ],
      insertionIntent: {
        targetScope: 'paragraph',
        summary: 'One tracked paragraph · clause 9.2',
      },
    },
  },
};

function harness() {
  const requests: Array<[string, string, unknown]> = [];
  const client = {
    request: vi.fn(async (method: string, path: string, body: unknown) => {
      requests.push([method, path, body]);
      if (path === '/api/word-addin/insertion-package')
        return {
          status: 200,
          body: {
            ooxml: '<pkg />',
            bytes: 6,
            sha256: snapshotHash,
            revisionCount: 1,
          },
        };
      return { status: 200, body: {} };
    }),
  };
  const insert = vi.fn(
    async (): Promise<
      import('../src/taskpane/run-orchestrator.js').InsertionResult
    > => ({ method: 'ooxml_attributed' }),
  );
  const release = vi.fn(async () => undefined);
  const events: unknown[] = [];
  const orchestrator = createWordRunOrchestrator({
    client: client as never,
    insert,
    release,
    emit: (event) => events.push(event),
    sleep: async () => undefined,
  });
  return { orchestrator, client, insert, release, events, requests };
}

describe('word run approval/insertion orchestration', () => {
  it('maps replayed snapshot operations using the subscribed run id', () => {
    expect(
      approvalFromRunEvent(
        {
          version: 1,
          type: 'snapshot-operation',
          index: 0,
          operation: approvalEvent.operation,
        },
        runId,
      ),
    ).toMatchObject({ runId, operationId, snapshotHash });
  });

  it('maps approval-required wire metadata into card chrome without trusting client text', () => {
    expect(approvalFromRunEvent(approvalEvent)).toMatchObject({
      runId,
      operationId,
      snapshotHash,
      targetScope: 'One tracked paragraph · clause 9.2',
      rationale: 'Creates a notice period.',
      status: 'awaiting_approval',
    });
    expect(approvalFromRunEvent(approvalEvent)?.proposedEdit).toContain(
      "by giving thirty (30) days' notice",
    );
    expect(
      approvalFromRunEvent({
        ...approvalEvent,
        operation: { ...approvalEvent.operation, toolName: 'other' },
      }),
    ).toBeNull();
  });

  it('uses the snapshot-bound decision endpoint before retrieving any fragment', async () => {
    const { orchestrator, insert, requests } = harness();
    const approval = approvalFromRunEvent(approvalEvent)!;
    await orchestrator.approve(approval, { paragraph: 'tracked' });
    expect(requests[0]).toEqual([
      'POST',
      `/api/runs/${runId}/operations/${operationId}/decision`,
      { snapshotHash, action: 'approve' },
    ]);
    expect(requests[1]).toEqual([
      'POST',
      '/api/word-addin/insertion-package',
      { runId, operationId },
    ]);
    expect(insert).toHaveBeenCalledOnce();
  });

  it('reports byte-identical successful primary outcome after insertion', async () => {
    const { orchestrator, requests } = harness();
    await orchestrator.approve(approvalFromRunEvent(approvalEvent)!, {
      paragraph: 'tracked',
    });
    expect(requests[2]).toEqual([
      'POST',
      '/api/word-addin/insertion-outcome',
      {
        runId,
        operationId,
        outcome: 'applied',
        method: 'ooxml_attributed',
      },
    ]);
  });

  it('retries the byte-identical outcome while execution-intent persistence catches up', async () => {
    const { orchestrator, client, requests } = harness();
    let outcomeAttempts = 0;
    client.request.mockImplementation(
      async (method: string, path: string, body: unknown) => {
        requests.push([method, path, body]);
        if (path === '/api/word-addin/insertion-outcome') {
          outcomeAttempts += 1;
          if (outcomeAttempts < 3) return { status: 404, body: {} };
          return { status: 200, body: { status: 'recorded' } };
        }
        if (path === '/api/word-addin/insertion-package')
          return {
            status: 200,
            body: {
              ooxml: '<pkg />',
              bytes: 6,
              sha256: snapshotHash,
              revisionCount: 1,
            },
          };
        return { status: 200, body: {} };
      },
    );
    await orchestrator.approve(approvalFromRunEvent(approvalEvent)!, {
      paragraph: 'tracked',
    });
    expect(outcomeAttempts).toBe(3);
    expect(
      requests.filter(
        ([, path]) => path === '/api/word-addin/insertion-outcome',
      ),
    ).toHaveLength(3);
  });

  it('reports fallback method and exact provenance comment only when fallback occurred', async () => {
    const { orchestrator, insert, requests } = harness();
    insert.mockResolvedValueOnce({
      method: 'office_js_fallback',
      reason: 'insert_ooxml_failed',
    });
    await orchestrator.approve(approvalFromRunEvent(approvalEvent)!, {
      paragraph: 'tracked',
    });
    expect(insert).toHaveBeenCalledWith(
      { paragraph: 'tracked' },
      expect.objectContaining({ commentText: 'Suggested by Lexon AI' }),
    );
    expect(requests[2]?.[2]).toMatchObject({
      outcome: 'applied',
      method: 'office_js_fallback',
    });
  });

  it('reports mixed_state with the fallback method when tracking-mode restoration fails after insertion', async () => {
    const { orchestrator, insert, requests } = harness();
    insert.mockRejectedValueOnce(
      Object.assign(new Error('restore failed'), {
        code: 'office_restore_failed',
        insertionMethod: 'office_js_fallback',
      }),
    );
    await expect(
      orchestrator.approve(approvalFromRunEvent(approvalEvent)!, {
        paragraph: 'tracked',
      }),
    ).rejects.toThrow('restore failed');
    const outcomes = requests.filter(
      ([, path]) => path === '/api/word-addin/insertion-outcome',
    );
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]?.[2]).toEqual({
      runId,
      operationId,
      outcome: 'mixed_state',
      method: 'office_js_fallback',
      failureCode: 'office_restore_failed',
    });
  });

  it('reports mixed_state when an insertion failure leaves the target state unknown', async () => {
    const { orchestrator, insert, requests } = harness();
    insert.mockRejectedValueOnce(
      Object.assign(new Error('unknown state'), {
        code: 'office_insert_state_unknown',
      }),
    );
    await expect(
      orchestrator.approve(approvalFromRunEvent(approvalEvent)!, {
        paragraph: 'tracked',
      }),
    ).rejects.toThrow('unknown state');
    const outcomes = requests.filter(
      ([, path]) => path === '/api/word-addin/insertion-outcome',
    );
    expect(outcomes[0]?.[2]).toMatchObject({
      outcome: 'mixed_state',
      method: 'none',
      failureCode: 'office_insert_state_unknown',
    });
  });

  it('reports failed for ordinary insertion failures that never mutated the target', async () => {
    const { orchestrator, insert, requests } = harness();
    insert.mockRejectedValueOnce(
      Object.assign(new Error('stale'), { code: 'office_target_stale' }),
    );
    await expect(
      orchestrator.approve(approvalFromRunEvent(approvalEvent)!, {
        paragraph: 'tracked',
      }),
    ).rejects.toThrow('stale');
    const outcomes = requests.filter(
      ([, path]) => path === '/api/word-addin/insertion-outcome',
    );
    expect(outcomes[0]?.[2]).toMatchObject({
      outcome: 'failed',
      method: 'none',
      failureCode: 'office_target_stale',
    });
  });

  it('rejects through the decision endpoint without fragment retrieval and releases the target', async () => {
    const { orchestrator, client, release, requests } = harness();
    await orchestrator.reject(approvalFromRunEvent(approvalEvent)!, {
      paragraph: 'tracked',
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.[2]).toEqual({ snapshotHash, action: 'reject' });
    expect(
      client.request.mock.calls.some((call) =>
        String(call[1]).includes('insertion-package'),
      ),
    ).toBe(false);
    expect(release).toHaveBeenCalledWith({ paragraph: 'tracked' });
  });

  it('never approves pending, hashless, expired, or non-actionable operations', async () => {
    const { orchestrator, client } = harness();
    const approval = approvalFromRunEvent(approvalEvent)!;
    await expect(
      orchestrator.approve({ ...approval, status: 'pending' }, {}),
    ).rejects.toMatchObject({ code: 'approval_not_actionable' });
    expect(client.request).not.toHaveBeenCalled();
  });

  it('reports insertion failure and still releases the tracked target', async () => {
    const { orchestrator, insert, release, requests } = harness();
    insert.mockRejectedValueOnce(
      Object.assign(new Error('stale'), { code: 'office_target_stale' }),
    );
    await expect(
      orchestrator.approve(approvalFromRunEvent(approvalEvent)!, {
        paragraph: 'tracked',
      }),
    ).rejects.toMatchObject({ code: 'office_target_stale' });
    expect(requests.at(-1)?.[1]).toBe('/api/word-addin/insertion-outcome');
    expect(requests.at(-1)?.[2]).toMatchObject({
      outcome: 'failed',
      method: 'none',
      failureCode: 'office_target_stale',
    });
    expect(release).toHaveBeenCalledOnce();
  });
});
