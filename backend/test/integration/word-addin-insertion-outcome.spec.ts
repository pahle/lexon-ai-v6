import { describe, expect, it, vi } from 'vitest';
import { AddinInsertionOutcomeService } from '../../src/modules/word-addin/addin-outcome.service.js';

const caller = {
  orgId: '018f35d7-c1d3-72e8-9d38-f7ef61d10101',
  userId: '018f35d7-c1d3-72e8-9d38-f7ef61d10102',
  sessionId: '018f35d7-c1d3-72e8-9d38-f7ef61d10103',
};
const report = {
  runId: '018f35d7-c1d3-72e8-9d38-f7ef61d10201',
  operationId: '018f35d7-c1d3-72e8-9d38-f7ef61d10202',
  outcome: 'applied' as const,
  method: 'ooxml_attributed' as const,
};

function serviceWith(operation: unknown) {
  const audits: unknown[] = [];
  const service = new AddinInsertionOutcomeService({
    operations: {
      loadForOutcome: vi.fn(async () => operation as never),
      recordOutcome: vi.fn(async () => 'recorded' as const),
    },
    audit: {
      append: vi.fn(async (event) => {
        audits.push(event);
      }),
    },
  });
  return { service, audits };
}

describe('word add-in insertion outcome reporting', () => {
  const approved = {
    id: report.operationId,
    orgId: caller.orgId,
    runId: report.runId,
    userId: caller.userId,
    decision: 'approve',
    toolName: 'word_insertion',
    result: { recorded: 'client_execution_intent' },
  };

  it('records a content-free applied outcome against the approved operation', async () => {
    const { service, audits } = serviceWith(approved);
    await expect(service.report(caller, report)).resolves.toEqual({
      status: 'recorded',
    });
    expect(audits).toEqual([
      expect.objectContaining({
        type: 'word_addin.insertion_outcome_reported.v1',
        metadata: expect.objectContaining({
          method: 'ooxml_attributed',
          outcome: 'applied',
        }),
      }),
    ]);
  });

  it('is idempotent only for byte-identical retry reports', async () => {
    const existing = {
      ...approved,
      result: {
        recorded: 'client_execution_intent',
        clientOutcome: { ...report, reportedBySessionId: caller.sessionId },
      },
    };
    const { service } = serviceWith(existing);
    await expect(service.report(caller, report)).resolves.toEqual({
      status: 'duplicate',
    });
  });

  it('rejects conflicting outcomes, foreign operations, and unapproved operations uniformly', async () => {
    for (const operation of [
      { ...approved, decision: null },
      { ...approved, userId: '018f35d7-c1d3-72e8-9d38-f7ef61d10999' },
      {
        ...approved,
        result: { clientOutcome: { ...report, outcome: 'failed' } },
      },
    ]) {
      const { service } = serviceWith(operation);
      await expect(service.report(caller, report)).rejects.toMatchObject({
        code: 'addin_insertion_outcome_unavailable',
      });
    }
  });

  it('requires failureCode exactly for failed or mixed-state reports', async () => {
    const { service } = serviceWith(approved);
    await expect(
      service.report(caller, { ...report, outcome: 'failed', method: 'none' }),
    ).rejects.toMatchObject({ code: 'addin_insertion_outcome_unavailable' });
  });
});
