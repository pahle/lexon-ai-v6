import { createHash } from 'node:crypto';

export const ADDIN_OUTCOME_UNAVAILABLE = 'addin_insertion_outcome_unavailable';

export class AddinInsertionOutcomeError extends Error {
  readonly code = ADDIN_OUTCOME_UNAVAILABLE;
  constructor() {
    super(ADDIN_OUTCOME_UNAVAILABLE);
    this.name = 'AddinInsertionOutcomeError';
  }
}

export interface OutcomeCaller {
  orgId: string;
  userId: string;
  sessionId?: string;
}

export interface OutcomeReport {
  runId: string;
  operationId: string;
  outcome: 'applied' | 'failed' | 'mixed_state';
  method: 'ooxml_attributed' | 'office_js_fallback' | 'none';
  failureCode?: string | undefined;
}

export interface OutcomeOperation {
  id: string;
  orgId: string;
  runId: string;
  userId: string;
  decision: string | null;
  toolName: string;
  result: unknown;
}

export interface OutcomeOperationPort {
  loadForOutcome(
    caller: OutcomeCaller,
    operationId: string,
  ): Promise<OutcomeOperation | null>;
  recordOutcome(
    caller: OutcomeCaller,
    operationId: string,
    outcome: Record<string, unknown>,
  ): Promise<'recorded' | 'conflict'>;
}

function unavailable(): never {
  throw new AddinInsertionOutcomeError();
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`,
      )
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function sameReport(
  a: unknown,
  report: OutcomeReport,
  sessionId?: string,
): boolean {
  if (!a || typeof a !== 'object') return false;
  const candidate = a as Record<string, unknown>;
  return (
    candidate['runId'] === report.runId &&
    candidate['operationId'] === report.operationId &&
    candidate['outcome'] === report.outcome &&
    candidate['method'] === report.method &&
    candidate['failureCode'] === report.failureCode &&
    candidate['reportedBySessionId'] === sessionId
  );
}

export class AddinInsertionOutcomeService {
  constructor(
    private readonly dependencies: {
      operations: OutcomeOperationPort;
      audit?: { append(event: Record<string, unknown>): Promise<void> };
    },
  ) {}

  async report(
    caller: OutcomeCaller,
    report: OutcomeReport,
  ): Promise<{ status: 'recorded' | 'duplicate' }> {
    if (
      (report.outcome !== 'applied' && !report.failureCode) ||
      (report.outcome === 'applied' && report.method === 'none') ||
      (report.outcome === 'applied' && report.failureCode)
    )
      unavailable();
    const operation = await this.dependencies.operations.loadForOutcome(
      caller,
      report.operationId,
    );
    if (
      !operation ||
      operation.orgId !== caller.orgId ||
      operation.userId !== caller.userId ||
      operation.runId !== report.runId ||
      operation.decision !== 'approve' ||
      operation.toolName !== 'word_insertion'
    )
      unavailable();
    const result =
      operation.result && typeof operation.result === 'object'
        ? (operation.result as Record<string, unknown>)
        : null;
    if (!result || result['recorded'] !== 'client_execution_intent')
      unavailable();
    const prior = result['clientOutcome'];
    if (prior !== undefined) {
      if (sameReport(prior, report, caller.sessionId))
        return { status: 'duplicate' };
      unavailable();
    }
    const stored = {
      ...report,
      reportedBySessionId: caller.sessionId ?? null,
    };
    if (
      (await this.dependencies.operations.recordOutcome(
        caller,
        report.operationId,
        stored,
      )) !== 'recorded'
    )
      unavailable();
    await this.dependencies.audit
      ?.append({
        type: 'word_addin.insertion_outcome_reported.v1',
        outcome: report.outcome === 'failed' ? 'failure' : 'success',
        actorUserId: caller.userId,
        subjectUserId: caller.userId,
        sessionId: caller.sessionId,
        orgId: caller.orgId,
        metadata: {
          operationId: report.operationId,
          runId: report.runId,
          outcome: report.outcome,
          method: report.method,
          outcomeHash: createHash('sha256')
            .update(canonical(stored))
            .digest('hex'),
          ...(report.failureCode ? { failureCode: report.failureCode } : {}),
        },
      })
      .catch(() => undefined);
    return { status: 'recorded' };
  }
}
