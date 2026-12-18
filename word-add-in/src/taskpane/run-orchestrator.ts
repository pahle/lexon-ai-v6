import { approvalIsActionable, type ApprovalView } from './state-machine.js';

interface ApiClient {
  request(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body: unknown,
  ): Promise<{
    status: number;
    body: unknown;
  }>;
}

export interface InsertionResult {
  method: 'ooxml_attributed' | 'office_js_fallback';
  reason?: string;
}

interface OrchestratorDependencies {
  client: ApiClient;
  insert(
    target: unknown,
    input: { ooxml: string; replacementText: string; commentText: string },
  ): Promise<InsertionResult>;
  release(target: unknown): Promise<void>;
  emit?(event: { type: string; [key: string]: unknown }): void;
  sleep?(ms: number): Promise<void>;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function approvalFromRunEvent(
  event: unknown,
  fallbackRunId = '',
): ApprovalView | null {
  const root = record(event);
  if (!root) return null;
  const operation = record(root['operation']);
  const live = root['type'] === 'approval-required';
  const replayed =
    root['type'] === 'snapshot-operation' &&
    operation?.['status'] === 'awaiting_approval';
  if (!live && !replayed) return null;
  if (!operation || operation['toolName'] !== 'word_insertion') return null;
  const input = record(operation['input']);
  const intent = record(input?.['insertionIntent']);
  const substitutions = Array.isArray(input?.['substitutions'])
    ? input['substitutions'].map((entry) => record(entry)).filter(Boolean)
    : [];
  const first = substitutions[0] as Record<string, unknown> | undefined;
  const snapshotHash = text(operation['snapshotHash']);
  const expiresAt = text(operation['expiresAt']);
  if (!snapshotHash || !expiresAt) return null;
  return {
    runId: text(root['runId']) || fallbackRunId,
    operationId: text(root['operationId']) || text(operation['operationId']),
    snapshotHash,
    targetScope: text(intent?.['summary']) || 'One tracked paragraph',
    proposedEdit: substitutions
      .map((entry) => text((entry as Record<string, unknown>)['replace']))
      .filter(Boolean)
      .join('\n'),
    rationale:
      text(first?.['reason']) ||
      'Review the proposed revision before insertion.',
    expiresAt,
    status: 'awaiting_approval',
  };
}

function replacementText(approval: ApprovalView): string {
  return approval.proposedEdit;
}

async function reportOutcome(
  client: ApiClient,
  approval: ApprovalView,
  outcome: Record<string, unknown>,
  sleep: (ms: number) => Promise<void>,
): Promise<void> {
  // Approval resumes the server run asynchronously. The execution tool writes
  // its client-execution-intent result in a later transaction, so an immediate
  // report can legitimately precede it. Byte-identical retry is explicitly
  // idempotent; conflicting/permanent reports remain uniformly unavailable.
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const response = await client.request(
      'POST',
      '/api/word-addin/insertion-outcome',
      {
        runId: approval.runId,
        operationId: approval.operationId,
        ...outcome,
      },
    );
    if (response.status === 200 || response.status !== 404) return;
    if (attempt < 19) await sleep(250);
  }
}

export function createWordRunOrchestrator(
  dependencies: OrchestratorDependencies,
) {
  async function decide(approval: ApprovalView, action: 'approve' | 'reject') {
    return dependencies.client.request(
      'POST',
      `/api/runs/${approval.runId}/operations/${approval.operationId}/decision`,
      { snapshotHash: approval.snapshotHash, action },
    );
  }

  const sleep =
    dependencies.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  return {
    async approve(
      approval: ApprovalView,
      target: unknown,
    ): Promise<InsertionResult> {
      if (!approvalIsActionable(approval)) {
        throw Object.assign(new Error('Approval is not actionable.'), {
          code: 'approval_not_actionable',
        });
      }
      let terminalError: unknown = null;
      try {
        const decision = await decide(approval, 'approve');
        if (decision.status !== 200) {
          throw Object.assign(new Error('Approval decision was refused.'), {
            code: 'approval_decision_refused',
          });
        }
        const fragment = await dependencies.client.request(
          'POST',
          '/api/word-addin/insertion-package',
          { runId: approval.runId, operationId: approval.operationId },
        );
        const body = record(fragment.body);
        if (fragment.status !== 200 || typeof body?.['ooxml'] !== 'string') {
          throw Object.assign(new Error('Insertion package is unavailable.'), {
            code: 'addin_insertion_unavailable',
          });
        }
        const inserted = await dependencies.insert(target, {
          ooxml: body['ooxml'],
          replacementText: replacementText(approval),
          commentText: 'Suggested by Lexon AI',
        });
        await reportOutcome(
          dependencies.client,
          approval,
          {
            outcome: 'applied',
            method: inserted.method,
          },
          sleep,
        );
        dependencies.emit?.({
          type: 'insertion-applied',
          method: inserted.method,
        });
        return inserted;
      } catch (error) {
        terminalError = error;
        const code =
          text((error as { code?: unknown })?.code) || 'office_insert_failed';
        // Spec §4.7 step 8: restore/unknown-state failures are mixed states —
        // the document may carry the insertion — never plain failures.
        const mixed =
          code === 'office_restore_failed' ||
          code === 'office_insert_state_unknown';
        const insertionMethod = text(
          (error as { insertionMethod?: unknown })?.insertionMethod,
        );
        await reportOutcome(
          dependencies.client,
          approval,
          {
            outcome: mixed ? 'mixed_state' : 'failed',
            method:
              insertionMethod === 'ooxml_attributed' ||
              insertionMethod === 'office_js_fallback'
                ? insertionMethod
                : 'none',
            failureCode: code,
          },
          sleep,
        ).catch(() => undefined);
        dependencies.emit?.({ type: 'insertion-failed', code });
        throw error;
      } finally {
        await dependencies.release(target).catch((releaseError: unknown) => {
          if (!terminalError) terminalError = releaseError;
        });
      }
    },

    async reject(approval: ApprovalView, target: unknown): Promise<void> {
      try {
        await decide(approval, 'reject');
        dependencies.emit?.({ type: 'insertion-rejected' });
      } finally {
        await dependencies.release(target);
      }
    },
  };
}
