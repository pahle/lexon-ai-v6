import { z } from 'zod';
import { RunErrorCodeSchema, type RunStreamEvent } from '@lexon/contracts';
import { buildAuthorizationPredicate } from './authorization-predicate.js';
import {
  applyClaimLaneLockTimeout,
  isLockWaitTimeout,
  requireSession,
  type TenantSession,
} from './tenant-session.js';
import { AiChatResourceRepository } from './ai-chat-resource.repository.js';
import type {
  StepClaim,
  StepCommit,
  StepRecord,
  StepState,
  CommittedStreamReference,
  TerminalStreamReference,
} from './ai-records.js';

const uuid = z.uuid();
interface StepRow {
  id: string;
  org_id: string;
  run_id: string;
  sequence: number;
  expected_version: number;
  state: StepState;
  fence: string | number;
  lease_until: Date | null;
  committed_text: string | null;
  commit_data: unknown | null;
  updated_at: Date;
}

function mapStep(row: StepRow): StepRecord {
  return {
    id: row.id,
    orgId: row.org_id,
    runId: row.run_id,
    sequence: row.sequence,
    expectedVersion: row.expected_version,
    state: row.state,
    fence: Number(row.fence),
    leaseUntil: row.lease_until,
    committedText: row.committed_text,
    commitData: row.commit_data,
    updatedAt: row.updated_at,
  };
}

function validClaim(tx: TenantSession, claim: StepClaim): boolean {
  const { ctx } = requireSession(tx);
  return (
    uuid.safeParse(claim.runId).success &&
    uuid.safeParse(claim.orgId).success &&
    uuid.safeParse(claim.userId).success &&
    uuid.safeParse(claim.stepId).success &&
    claim.orgId === ctx.orgId &&
    claim.userId === ctx.userId &&
    Number.isSafeInteger(claim.sequence) &&
    claim.sequence > 0 &&
    Number.isSafeInteger(claim.expectedVersion) &&
    claim.expectedVersion > 0 &&
    Number.isSafeInteger(claim.fence) &&
    claim.fence > 0 &&
    claim.leaseUntil instanceof Date &&
    Number.isFinite(claim.leaseUntil.getTime())
  );
}

function validLease(leaseMs: number): boolean {
  return Number.isSafeInteger(leaseMs) && leaseMs > 0;
}

export class AiStepRepository {
  private readonly chatResources = new AiChatResourceRepository();
  async deletedCancellationFacts(
    tx: TenantSession,
    claim: StepClaim,
  ): Promise<{ activeAttemptIds: string[]; purged?: boolean } | null> {
    if (!validClaim(tx, claim)) return null;
    const { client } = requireSession(tx);
    const result = await client.query<{ active_attempt_ids: string[] }>(
      `SELECT active_attempt_ids FROM ops.ai_chat_deleted_cancel_facts($1,$2,$3,$4,$5,$6,$7)`,
      [
        claim.orgId,
        claim.userId,
        claim.runId,
        claim.expectedVersion,
        claim.sequence,
        claim.stepId,
        claim.fence,
      ],
    );
    if (result.rows[0])
      return { activeAttemptIds: result.rows[0].active_attempt_ids };
    const purged = await client.query<{
      active_attempt_ids: string[];
      purged: boolean;
    }>(
      `SELECT active_attempt_ids,purged FROM ops.ai_chat_deleted_run_facts($1,$2,$3,$4,$5,$6,$7)`,
      [
        claim.orgId,
        claim.userId,
        claim.runId,
        claim.expectedVersion,
        claim.sequence,
        claim.stepId,
        claim.fence,
      ],
    );
    return purged.rows[0]?.purged
      ? { activeAttemptIds: purged.rows[0].active_attempt_ids, purged: true }
      : null;
  }

  async finalizeDeletedCancellation(
    tx: TenantSession,
    claim: StepClaim,
  ): Promise<{ changed: boolean; activeAttemptIds: string[] }> {
    if (!validClaim(tx, claim)) return { changed: false, activeAttemptIds: [] };
    const { client } = requireSession(tx);
    const result = await client.query<{
      changed: boolean;
      active_attempt_ids: string[];
    }>(
      `SELECT changed,active_attempt_ids FROM ops.ai_chat_finalize_deleted_cancel($1,$2,$3,$4,$5,$6,$7)`,
      [
        claim.orgId,
        claim.userId,
        claim.runId,
        claim.expectedVersion,
        claim.sequence,
        claim.stepId,
        claim.fence,
      ],
    );
    return {
      changed: result.rows[0]?.changed === true,
      activeAttemptIds: result.rows[0]?.active_attempt_ids ?? [],
    };
  }

  /**
   * F6 §9 claim-path probe: returns the live run's status/version and the
   * pending-or-claimed step at next_sequence through the definer — the run
   * row itself is invisible to lexon_app once the chat owner loses project
   * access, so this is the only way a claim learns the run still exists.
   */
  async accessLossFacts(
    tx: TenantSession,
    input: { runId: string },
  ): Promise<{
    runStatus: string;
    runVersion: number;
    nextSequence: number;
    stepId: string | null;
    stepSequence: number | null;
    stepExpectedVersion: number | null;
    stepFence: number | null;
    stepState: string | null;
  } | null> {
    const { client, ctx } = requireSession(tx);
    if (!ctx.userId || !uuid.safeParse(input.runId).success) return null;
    // The definer takes the org claim lane; bound its wait like every other
    // claim-lane call in this transaction.
    await applyClaimLaneLockTimeout(client);
    const result = await client.query<{
      run_status: string;
      run_version: number;
      next_sequence: number;
      step_id: string | null;
      step_sequence: number | null;
      step_expected_version: number | null;
      step_fence: number | null;
      step_state: string | null;
    }>(`SELECT * FROM ops.lexon_ai_access_loss_facts($1,$2,$3)`, [
      ctx.orgId,
      ctx.userId,
      input.runId,
    ]);
    const row = result.rows[0];
    if (!row) return null;
    return {
      runStatus: row.run_status,
      runVersion: Number(row.run_version),
      nextSequence: Number(row.next_sequence),
      stepId: row.step_id,
      stepSequence:
        row.step_sequence === null ? null : Number(row.step_sequence),
      stepExpectedVersion:
        row.step_expected_version === null
          ? null
          : Number(row.step_expected_version),
      stepFence: row.step_fence === null ? null : Number(row.step_fence),
      stepState: row.step_state,
    };
  }

  /**
   * F6 §9 claim/resume-path settler: fails the caller's claimed step,
   * settles its attempts and every outstanding operation, fails the run
   * AI_ACCESS_REVOKED, appends the audit pair and notifies bound chats —
   * all inside the definer because every row is invisible to lexon_app.
   * The caller's step coordinates are verified against the locked rows;
   * changed=false for every refused probe.
   */
  async finalizeAccessLoss(
    tx: TenantSession,
    claim: Pick<
      StepClaim,
      | 'runId'
      | 'orgId'
      | 'userId'
      | 'stepId'
      | 'sequence'
      | 'expectedVersion'
      | 'fence'
    >,
  ): Promise<{ changed: boolean; runVersion: number | null }> {
    const { client, ctx } = requireSession(tx);
    if (
      !uuid.safeParse(claim.runId).success ||
      !uuid.safeParse(claim.orgId).success ||
      !uuid.safeParse(claim.userId).success ||
      !uuid.safeParse(claim.stepId).success ||
      claim.orgId !== ctx.orgId ||
      claim.userId !== ctx.userId ||
      !Number.isSafeInteger(claim.sequence) ||
      claim.sequence < 1 ||
      !Number.isSafeInteger(claim.expectedVersion) ||
      claim.expectedVersion < 1 ||
      !Number.isSafeInteger(claim.fence) ||
      // A pending step legitimately carries fence=0 (insertInitial) — only
      // negative fences are refused, matching the definer.
      claim.fence < 0
    )
      return { changed: false, runVersion: null };
    await applyClaimLaneLockTimeout(client);
    const result = await client.query<{
      changed: boolean;
      run_version: number | null;
      run_status: string | null;
    }>(
      `SELECT changed,run_version,run_status
         FROM ops.lexon_ai_finalize_access_loss($1,$2,$3,$4,$5,$6,$7)`,
      [
        claim.orgId,
        claim.userId,
        claim.runId,
        claim.expectedVersion,
        claim.sequence,
        claim.stepId,
        claim.fence,
      ],
    );
    return {
      changed: result.rows[0]?.changed === true,
      runVersion:
        result.rows[0]?.run_version === null ||
        result.rows[0]?.run_version === undefined
          ? null
          : Number(result.rows[0].run_version),
    };
  }

  async streamCommittedProof(
    tx: TenantSession,
    claim: CommittedStreamReference,
    events: readonly RunStreamEvent[],
  ): Promise<
    | {
        status:
          | 'running'
          | 'awaiting_approval'
          | 'completed'
          | 'failed'
          | 'cancelled';
        runVersion: number;
        nextSequence: number;
        stepId: string;
        sequence: number;
        expectedVersion: number;
        fence: number;
        streamGeneration: number;
      }
    | undefined
  > {
    if (!validTerminalReference(tx, claim)) return undefined;
    const { client, ctx } = requireSession(tx);
    // §5 row 10: viewer-level stream access — a viewer claim is authorized
    // through the chat read predicate; the run initiator keeps publish
    // authority (write arms stay initiating_user_id owner-only — zero-resource
    // runs have no chat link to test).
    const scope = buildAuthorizationPredicate({
      scope: 'chat-read',
      orgId: ctx.orgId,
      userId: claim.userId,
      excludeDeleted: true,
    });
    const params: unknown[] = [
      scope.orgId,
      claim.runId,
      claim.userId,
      claim.sequence,
      claim.expectedVersion,
      claim.stepId,
      claim.fence,
      claim.committedRunVersion,
      claim.committedStatus,
    ];
    // One publication authorizes a whole event batch in a single query (one
    // tenant tx per publishCommitted call, not per part — the per-part loop
    // made a 15-event batch cost 15 serialized tenant transactions against the
    // 250 ms publication deadline). The per-event arms join one VALUES list in
    // a single aggregate: a per-arm EXISTS subplan costs ~4 ms per event (a
    // 32-part batch ~125 ms), while one run-scoped scan over app.ai_operations
    // is a few ms. count(*) = arm count ⇔ every event's arm matched.
    const armValues: string[] = [];
    for (const event of events) {
      if (!('operationId' in event) || event.operationId == null) continue;
      const idParam = `$${params.length + 1}`;
      const typeParam = `$${params.length + 2}`;
      const statusParam = `$${params.length + 3}`;
      params.push(
        event.operationId,
        event.type,
        event.type === 'operation-status' ? event.status : '',
      );
      armValues.push(`(${idParam},${typeParam},${statusParam})`);
    }
    const armCountParam = armValues.length > 0 ? `$${params.length + 1}` : '';
    if (armValues.length > 0) params.push(armValues.length);
    const armCheck =
      armValues.length > 0
        ? `AND (SELECT count(*) FROM (VALUES ${armValues.join(',')})
                AS arm(op_id, ev_type, ev_status)
             JOIN app.ai_operations o
               ON o.org_id=s.org_id AND o.run_id=s.run_id AND o.id=arm.op_id::uuid
             JOIN app.ai_steps operation_step
               ON operation_step.org_id=o.org_id AND operation_step.run_id=o.run_id
              AND operation_step.id=o.step_id
             WHERE operation_step.sequence<=s.sequence AND (
               (arm.ev_type='approval-required' AND o.status='awaiting_approval'
                 AND o.kind='approval') OR
               (arm.ev_type='question-required' AND o.status='awaiting_approval'
                 AND o.kind='question') OR
               (arm.ev_type='data-subagent') OR
               (arm.ev_type='tool-input-available') OR
               (arm.ev_type='tool-output-available' AND
                 o.status IN ('succeeded','failed','outcome_unknown','answered')) OR
               (arm.ev_type='operation-status' AND
                 CASE WHEN o.status='succeeded' THEN 'completed' ELSE o.status END=arm.ev_status)
             )) = ${armCountParam}`
        : '';
    const result = await client.query<{
      status:
        'running' | 'awaiting_approval' | 'completed' | 'failed' | 'cancelled';
      run_version: number;
      next_sequence: number;
      step_id: string;
      sequence: number;
      expected_version: number;
      fence: number;
      stream_generation: number | string;
    }>(
      `SELECT r.status,r.run_version,r.next_sequence,s.id AS step_id,
              s.sequence,s.expected_version,s.fence,r.stream_generation
       FROM app.ai_runs r JOIN app.ai_steps s ON s.org_id=r.org_id AND s.run_id=r.id
       WHERE r.org_id=$1 AND r.id=$2
         AND (r.initiating_user_id=$3 OR EXISTS (
           SELECT 1 FROM app.chat_runs cr
           JOIN app.chats c ON c.org_id=cr.org_id AND c.id=cr.chat_id
           WHERE cr.org_id=r.org_id AND cr.run_id=r.id AND cr.kind='answer'
             AND ${scope.where('c', '$1', '$3')}))
         AND r.status=$9 AND r.run_version=$8
         AND r.next_sequence >= $4 + 1
         AND s.id=$6 AND s.sequence=$4 AND s.expected_version=$5 AND s.fence=$7
         AND s.state IN ('committed','awaiting_approval')
         ${armCheck}
         AND NOT EXISTS (
           SELECT 1 FROM app.ai_steps newer
           WHERE newer.org_id=s.org_id AND newer.run_id=s.run_id
             AND newer.sequence>s.sequence AND newer.state IN ('committed','awaiting_approval')
         )`,
      params,
    );
    const row = result.rows[0];
    return row
      ? {
          status: row.status,
          runVersion: Number(row.run_version),
          nextSequence: Number(row.next_sequence),
          stepId: row.step_id,
          sequence: Number(row.sequence),
          expectedVersion: Number(row.expected_version),
          fence: Number(row.fence),
          streamGeneration: Number(row.stream_generation),
        }
      : undefined;
  }

  async streamActiveProof(
    tx: TenantSession,
    claim: StepClaim,
  ): Promise<
    | {
        runVersion: number;
        nextSequence: number;
        status: 'queued' | 'running' | 'awaiting_approval' | 'cancelling';
        stepId: string;
        sequence: number;
        expectedVersion: number;
        fence: number;
        leaseUntil: Date;
        streamGeneration: number;
      }
    | undefined
  > {
    if (!validClaim(tx, claim)) return undefined;
    const { client, ctx } = requireSession(tx);
    // §5 row 10: viewer-level stream access — a viewer claim is authorized
    // through the chat read predicate; the run initiator keeps publish
    // authority (zero-resource runs have no chat link to test).
    const scope = buildAuthorizationPredicate({
      scope: 'chat-read',
      orgId: ctx.orgId,
      userId: claim.userId,
      excludeDeleted: true,
    });
    const result = await client.query<{
      run_version: number;
      next_sequence: number;
      status: 'queued' | 'running' | 'awaiting_approval' | 'cancelling';
      step_id: string;
      sequence: number;
      expected_version: number;
      fence: number;
      lease_until: Date;
      stream_generation: number | string;
    }>(
      `SELECT r.run_version,r.next_sequence,r.status,r.stream_generation,
              s.id AS step_id,s.sequence,s.expected_version,s.fence,s.lease_until
       FROM app.ai_runs r JOIN app.ai_steps s ON s.org_id=r.org_id AND s.run_id=r.id
       WHERE r.org_id=$1 AND r.id=$2 AND r.run_version=$3 AND r.next_sequence=$4
         AND (r.initiating_user_id=$7 OR EXISTS (
           SELECT 1 FROM app.chat_runs cr
           JOIN app.chats c ON c.org_id=cr.org_id AND c.id=cr.chat_id
           WHERE cr.org_id=r.org_id AND cr.run_id=r.id AND cr.kind='answer'
             AND ${scope.where('c', '$1', '$7')}))
         AND r.status IN ('queued','running','awaiting_approval','cancelling')
         AND s.id=$5 AND s.sequence=$4 AND s.expected_version=$3 AND s.fence=$6
         AND s.state='claimed' AND s.lease_until>clock_timestamp()`,
      [
        scope.orgId,
        claim.runId,
        claim.expectedVersion,
        claim.sequence,
        claim.stepId,
        claim.fence,
        scope.userId,
      ],
    );
    const row = result.rows[0];
    return row
      ? {
          runVersion: Number(row.run_version),
          nextSequence: Number(row.next_sequence),
          status: row.status,
          stepId: row.step_id,
          sequence: Number(row.sequence),
          expectedVersion: Number(row.expected_version),
          fence: Number(row.fence),
          leaseUntil: row.lease_until,
          streamGeneration: Number(row.stream_generation),
        }
      : undefined;
  }

  async advanceStreamGeneration(
    tx: TenantSession,
    claim: StepClaim,
    observed: number,
  ): Promise<number | undefined> {
    if (
      !validClaim(tx, claim) ||
      !Number.isSafeInteger(observed) ||
      observed < 0 ||
      !(await this.lockResourceForRun(tx, claim.runId)) ||
      !(await this.lockClaim(tx, claim))
    )
      return undefined;
    const { client } = requireSession(tx);
    const result = await client.query<{ stream_generation: number | string }>(
      `UPDATE app.ai_runs r SET stream_generation=CASE
          WHEN r.stream_generation=$3 THEN r.stream_generation+1
          ELSE r.stream_generation END
       WHERE r.org_id=$1 AND r.id=$2 AND r.stream_generation>=$3
       RETURNING stream_generation`,
      [claim.orgId, claim.runId, observed],
    );
    const generation = result.rows[0]?.stream_generation;
    return generation === undefined ? undefined : Number(generation);
  }

  async streamTerminalProof(
    tx: TenantSession,
    claim: TerminalStreamReference,
  ): Promise<
    | {
        status: 'completed' | 'failed' | 'cancelled';
        errorCode?: string;
        runVersion: number;
        nextSequence: number;
        latestCommittedStepId: string;
        latestCommittedSequence: number;
        latestCommittedExpectedVersion: number;
        latestCommittedFence: number;
        streamGeneration: number;
      }
    | undefined
  > {
    if (!validTerminalReference(tx, claim)) return undefined;
    const { client, ctx } = requireSession(tx);
    // §5 row 10: viewer-level stream access — a viewer claim is authorized
    // through the chat read predicate; the run initiator keeps publish
    // authority (zero-resource runs have no chat link to test).
    const scope = buildAuthorizationPredicate({
      scope: 'chat-read',
      orgId: ctx.orgId,
      userId: claim.userId,
      excludeDeleted: true,
    });
    const result = await client.query<{
      status: 'completed' | 'failed' | 'cancelled';
      error_code: string | null;
      run_version: number;
      next_sequence: number;
      latest_step_id: string | null;
      latest_sequence: number | null;
      latest_expected_version: number | null;
      latest_fence: number | null;
      stream_generation: number | string;
    }>(
      `SELECT r.status,r.run_version,r.next_sequence,
              s.id AS latest_step_id,s.sequence AS latest_sequence,
              s.expected_version AS latest_expected_version,s.fence AS latest_fence,
              r.error_code,r.stream_generation
       FROM app.ai_runs r
       LEFT JOIN LATERAL (
         SELECT id,sequence,expected_version,fence FROM app.ai_steps s
         WHERE s.org_id=r.org_id AND s.run_id=r.id AND (
           (NOT $3 AND s.state IN ('committed','awaiting_approval')) OR
           ($3 AND s.id=$4 AND s.sequence=$5 AND (
             (r.status='failed' AND s.state='failed' AND s.sequence=r.next_sequence-1) OR
             (r.status='cancelled' AND s.state IN ('pending','claimed')
               AND s.sequence=r.next_sequence AND s.expected_version<=r.run_version)
           ) AND NOT EXISTS (
             SELECT 1 FROM app.ai_steps prior
             WHERE prior.org_id=r.org_id AND prior.run_id=r.id
               AND prior.state IN ('committed','awaiting_approval')
           ))
         )
         ORDER BY sequence DESC,updated_at DESC LIMIT 1
       ) s ON true
       WHERE r.org_id=$1 AND r.id=$2
         AND (r.initiating_user_id=$6 OR EXISTS (
           SELECT 1 FROM app.chat_runs cr
           JOIN app.chats c ON c.org_id=cr.org_id AND c.id=cr.chat_id
           WHERE cr.org_id=r.org_id AND cr.run_id=r.id AND cr.kind='answer'
             AND ${scope.where('c', '$1', '$6')}))
         AND r.status IN ('completed','failed','cancelled')`,
      [
        scope.orgId,
        claim.runId,
        claim.neutral === true,
        claim.stepId,
        claim.sequence,
        scope.userId,
      ],
    );
    const row = result.rows[0];
    if (
      row &&
      row.latest_step_id === claim.stepId &&
      Number(row.latest_sequence) === claim.sequence &&
      Number(row.latest_expected_version) === claim.expectedVersion &&
      Number(row.latest_fence) === claim.fence
    ) {
      const safeCode = RunErrorCodeSchema.safeParse(row.error_code);
      return {
        status: row.status,
        ...(safeCode.success ? { errorCode: safeCode.data } : {}),
        runVersion: Number(row.run_version),
        nextSequence: Number(row.next_sequence),
        latestCommittedStepId: row.latest_step_id!,
        latestCommittedSequence: Number(row.latest_sequence),
        latestCommittedExpectedVersion: Number(row.latest_expected_version),
        latestCommittedFence: Number(row.latest_fence),
        streamGeneration: Number(row.stream_generation),
      };
    }
    // F6 §9: the app-role read above returns nothing once the initiator loses
    // project access — the run and its bound chat are both RLS-invisible.
    // The definer repeats the same step-shape rules and this side still
    // enforces the caller's coordinate match before a finish may write.
    const fallback = await client.query<{
      status: 'completed' | 'failed' | 'cancelled';
      error_code: string | null;
      run_version: number;
      next_sequence: number;
      step_id: string;
      sequence: number;
      expected_version: number;
      fence: number | string;
      stream_generation: number | string;
    }>(`SELECT * FROM ops.lexon_ai_terminal_stream_proof($1,$2,$3)`, [
      ctx.orgId,
      ctx.userId,
      claim.runId,
    ]);
    const proof = fallback.rows[0];
    if (
      !proof ||
      proof.step_id !== claim.stepId ||
      Number(proof.sequence) !== claim.sequence ||
      Number(proof.expected_version) !== claim.expectedVersion ||
      Number(proof.fence) !== claim.fence
    )
      return undefined;
    const proofCode = RunErrorCodeSchema.safeParse(proof.error_code);
    return {
      status: proof.status,
      ...(proofCode.success ? { errorCode: proofCode.data } : {}),
      runVersion: Number(proof.run_version),
      nextSequence: Number(proof.next_sequence),
      latestCommittedStepId: proof.step_id,
      latestCommittedSequence: Number(proof.sequence),
      latestCommittedExpectedVersion: Number(proof.expected_version),
      latestCommittedFence: Number(proof.fence),
      streamGeneration: Number(proof.stream_generation),
    };
  }

  async advanceTerminalStreamGeneration(
    tx: TenantSession,
    claim: TerminalStreamReference,
    observed: number,
  ): Promise<number | undefined> {
    if (
      !validTerminalReference(tx, claim) ||
      !Number.isSafeInteger(observed) ||
      observed < 0 ||
      !(await this.lockResourceForRun(tx, claim.runId)) ||
      !(await this.streamTerminalProof(tx, claim))
    )
      return undefined;
    const { client } = requireSession(tx);
    const result = await client.query<{ stream_generation: number | string }>(
      `UPDATE app.ai_runs SET stream_generation=CASE
         WHEN stream_generation=$3 THEN stream_generation+1 ELSE stream_generation END
       WHERE org_id=$1 AND id=$2 AND status IN ('completed','failed','cancelled')
         AND stream_generation >= $3 RETURNING stream_generation`,
      [claim.orgId, claim.runId, observed],
    );
    const generation = result.rows[0]?.stream_generation;
    return generation === undefined ? undefined : Number(generation);
  }

  async insertInitial(
    tx: TenantSession,
    input: {
      readonly id: string;
      readonly runId: string;
      readonly sequence?: number;
      readonly expectedVersion?: number;
    },
  ): Promise<void> {
    const sequence = input.sequence ?? 1;
    const expectedVersion = input.expectedVersion ?? 1;
    if (
      !uuid.safeParse(input.id).success ||
      !uuid.safeParse(input.runId).success ||
      !Number.isSafeInteger(sequence) ||
      sequence < 1 ||
      !Number.isSafeInteger(expectedVersion) ||
      expectedVersion < 1
    )
      throw new Error('Invalid AI step');
    const { client, ctx } = requireSession(tx);
    await client.query(
      `INSERT INTO app.ai_steps(id,org_id,run_id,sequence,expected_version,state)
       VALUES($1,$2,$3,$4,$5,'pending')`,
      [input.id, ctx.orgId, input.runId, sequence, expectedVersion],
    );
  }

  async find(
    tx: TenantSession,
    input: { runId: string; sequence: number },
  ): Promise<StepRecord | null> {
    if (
      !uuid.safeParse(input.runId).success ||
      !Number.isSafeInteger(input.sequence) ||
      input.sequence < 1
    )
      throw new Error('Invalid AI step lookup');
    const { client, ctx } = requireSession(tx);
    const scope = buildAuthorizationPredicate(ctx);
    const result = await client.query<StepRow>(
      'SELECT * FROM app.ai_steps WHERE org_id=$1 AND run_id=$2 AND sequence=$3',
      [scope.orgId, input.runId, input.sequence],
    );
    return result.rows[0] ? mapStep(result.rows[0]) : null;
  }

  async committedHistory(
    tx: TenantSession,
    input: { runId: string; beforeSequence: number },
  ): Promise<StepRecord[]> {
    if (
      !uuid.safeParse(input.runId).success ||
      !Number.isSafeInteger(input.beforeSequence) ||
      input.beforeSequence < 1
    )
      throw new Error('Invalid AI step history lookup');
    const { client, ctx } = requireSession(tx);
    const scope = buildAuthorizationPredicate(ctx);
    const result = await client.query<StepRow>(
      `SELECT * FROM app.ai_steps
       WHERE org_id=$1 AND run_id=$2 AND sequence<$3
         AND state IN ('committed','awaiting_approval')
       ORDER BY sequence`,
      [scope.orgId, input.runId, input.beforeSequence],
    );
    return result.rows.map(mapStep);
  }

  async lockCurrent(
    tx: TenantSession,
    input: { runId: string; sequence: number },
  ): Promise<StepRecord | null> {
    if (
      !uuid.safeParse(input.runId).success ||
      !Number.isSafeInteger(input.sequence) ||
      input.sequence < 1
    )
      throw new Error('Invalid AI step lookup');
    const { client, ctx } = requireSession(tx);
    const scope = buildAuthorizationPredicate(ctx);
    const result = await client.query<StepRow>(
      `SELECT * FROM app.ai_steps
       WHERE org_id=$1 AND run_id=$2 AND sequence=$3 FOR UPDATE`,
      [scope.orgId, input.runId, input.sequence],
    );
    return result.rows[0] ? mapStep(result.rows[0]) : null;
  }

  async failExpiredCurrent(
    tx: TenantSession,
    input: {
      runId: string;
      sequence: number;
      expectedVersion: number;
      stepId: string;
      fence: number;
    },
  ): Promise<{ changed: boolean; unknownAttemptIds: string[] }> {
    const { client, ctx } = requireSession(tx);
    const scope = buildAuthorizationPredicate(ctx);
    const result = await client.query(
      `UPDATE app.ai_steps SET state='failed',lease_until=NULL,updated_at=clock_timestamp()
       WHERE org_id=$1 AND run_id=$2 AND id=$3 AND sequence=$4 AND expected_version=$5
         AND fence=$6 AND (state='pending' OR
           (state='claimed' AND lease_until<=clock_timestamp())) RETURNING state`,
      [
        scope.orgId,
        input.runId,
        input.stepId,
        input.sequence,
        input.expectedVersion,
        input.fence,
      ],
    );
    if (result.rowCount !== 1) return { changed: false, unknownAttemptIds: [] };
    const attempts = await client.query<{ id: string }>(
      `UPDATE app.ai_attempts SET active=false,outcome='unknown',settled_at=clock_timestamp()
       WHERE org_id=$1 AND step_id=$2 AND fence=$3 AND active=true RETURNING id`,
      [scope.orgId, input.stepId, input.fence],
    );
    return {
      changed: true,
      unknownAttemptIds: attempts.rows.map((row) => row.id),
    };
  }

  /** Lock and revalidate the run before the step; locks remain held by the caller's transaction. */
  async lockClaim(tx: TenantSession, claim: StepClaim): Promise<boolean> {
    if (!validClaim(tx, claim)) return false;
    const { client } = requireSession(tx);
    await this.lockTenantClaimGuard(tx);
    const run = await client.query(
      `SELECT 1 FROM app.ai_runs
       WHERE org_id=$1 AND id=$2 AND next_sequence=$4 AND (
         (run_version=$3 AND status IN ('queued','running','awaiting_approval')) OR
         (run_version=$3+1 AND status='cancelling')
       )
       FOR UPDATE`,
      [claim.orgId, claim.runId, claim.expectedVersion, claim.sequence],
    );
    if (run.rowCount !== 1) return false;
    const step = await client.query(
      `SELECT 1 FROM app.ai_steps
       WHERE org_id=$1 AND run_id=$2 AND id=$3 AND sequence=$4 AND expected_version=$5
         AND fence=$6 AND state='claimed' AND lease_until>clock_timestamp()
       FOR UPDATE`,
      [
        claim.orgId,
        claim.runId,
        claim.stepId,
        claim.sequence,
        claim.expectedVersion,
        claim.fence,
      ],
    );
    return step.rowCount === 1;
  }

  async claim(
    tx: TenantSession,
    input: {
      runId: string;
      sequence: number;
      expectedVersion: number;
      leaseMs: number;
    },
  ): Promise<{ claim: StepClaim; unknownAttemptIds: string[] } | null> {
    const { client, ctx } = requireSession(tx);
    if (
      !ctx.userId ||
      !uuid.safeParse(input.runId).success ||
      !Number.isSafeInteger(input.sequence) ||
      input.sequence < 1 ||
      !Number.isSafeInteger(input.expectedVersion) ||
      input.expectedVersion < 1 ||
      !validLease(input.leaseMs)
    )
      return null;
    const scope = buildAuthorizationPredicate(ctx);
    let current: (StepRow & { lease_live: boolean }) | undefined;
    try {
      // Lock-acquisition section only: once writes begin a 55P03 must
      // propagate so the transaction rolls back instead of reporting a
      // "no claim" while partial settlement has already committed.
      await this.lockTenantClaimGuard(tx);
      if (!(await this.chatResources.lockLiveForRun(tx, input.runId)))
        return null;
      const run = await client.query(
        `SELECT 1 FROM app.ai_runs WHERE org_id=$1 AND id=$2 AND run_version=$3
         AND next_sequence=$4 AND status IN ('queued','running','awaiting_approval','cancelling') FOR UPDATE`,
        [scope.orgId, input.runId, input.expectedVersion, input.sequence],
      );
      if (run.rowCount !== 1) return null;
      const selected = await client.query<StepRow & { lease_live: boolean }>(
        `SELECT s.*,(s.lease_until IS NOT NULL AND s.lease_until>clock_timestamp()) AS lease_live
         FROM app.ai_steps s
         WHERE s.org_id=$1 AND s.run_id=$2 AND s.sequence=$3 AND s.expected_version=$4
         FOR UPDATE`,
        [scope.orgId, input.runId, input.sequence, input.expectedVersion],
      );
      current = selected.rows[0];
      if (!current || !['pending', 'claimed'].includes(current.state))
        return null;
      if (current.state === 'claimed' && current.lease_live) return null;
      const liveClaims = await client.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM app.ai_steps
         WHERE org_id=$1 AND state='claimed' AND lease_until>clock_timestamp()`,
        [scope.orgId],
      );
      if (Number(liveClaims.rows[0]?.count ?? 0) >= 2) return null;
    } catch (error) {
      if (isLockWaitTimeout(error)) return null;
      throw error;
    }

    const unknownAttemptIds: string[] = [];
    if (current.state === 'claimed') {
      const attempts = await client.query<{ id: string }>(
        `UPDATE app.ai_attempts SET active=false,outcome='unknown',settled_at=clock_timestamp()
         WHERE org_id=$1 AND step_id=$2 AND fence=$3 AND active=true RETURNING id`,
        [scope.orgId, current.id, current.fence],
      );
      unknownAttemptIds.push(...attempts.rows.map((row) => row.id));
    }
    const claimed = await client.query<StepRow>(
      `UPDATE app.ai_steps SET state='claimed',fence=fence+1,
       lease_until=clock_timestamp()+($5 * interval '1 millisecond'),updated_at=clock_timestamp()
       WHERE org_id=$1 AND run_id=$2 AND sequence=$3 AND expected_version=$4
       RETURNING *`,
      [
        scope.orgId,
        input.runId,
        input.sequence,
        input.expectedVersion,
        input.leaseMs,
      ],
    );
    const row = claimed.rows[0];
    if (!row) return null;
    return {
      claim: {
        runId: row.run_id,
        orgId: row.org_id,
        userId: ctx.userId,
        stepId: row.id,
        sequence: row.sequence,
        expectedVersion: row.expected_version,
        fence: Number(row.fence),
        leaseUntil: row.lease_until!,
      },
      unknownAttemptIds,
    };
  }

  private async lockOrganizationClaimGuard(
    client: ReturnType<typeof requireSession>['client'],
    orgId: string,
  ): Promise<void> {
    // Bound every lock wait in this transaction: the org claim lane serializes
    // claim mutations, and a stalled writer must never hang its followers past
    // CLAIM_LANE_LOCK_TIMEOUT_MS (readers translate 55P03 into "unavailable").
    await applyClaimLaneLockTimeout(client);
    await client.query(
      `SELECT pg_advisory_xact_lock(
        hashtextextended('lexon.ai_step_claim:' || $1::text, 0)
      )`,
      [orgId],
    );
  }

  /** Acquire before any run/step row lock in a transaction that will mutate a claim. */
  async lockTenantClaimGuard(tx: TenantSession): Promise<void> {
    const { client, ctx } = requireSession(tx);
    await this.lockOrganizationClaimGuard(client, ctx.orgId);
  }

  async lockResourceForRun(tx: TenantSession, runId: string): Promise<boolean> {
    await this.lockTenantClaimGuard(tx);
    return this.chatResources.lockLiveForRun(tx, runId);
  }

  async renew(
    tx: TenantSession,
    claim: StepClaim,
    leaseMs: number,
  ): Promise<boolean> {
    if (
      !validClaim(tx, claim) ||
      !validLease(leaseMs) ||
      !(await this.lockResourceForRun(tx, claim.runId)) ||
      !(await this.lockClaim(tx, claim))
    )
      return false;
    const { client } = requireSession(tx);
    const result = await client.query(
      `UPDATE app.ai_steps s SET lease_until=clock_timestamp()+($7 * interval '1 millisecond'),updated_at=clock_timestamp()
       FROM app.ai_runs r
       WHERE s.org_id=$1 AND s.run_id=$2 AND s.id=$3 AND s.sequence=$4
         AND s.expected_version=$5 AND s.fence=$6 AND s.state='claimed'
         AND s.lease_until>clock_timestamp() AND r.org_id=s.org_id AND r.id=s.run_id
         AND r.next_sequence=$4
         AND ((r.run_version=$5 AND r.status IN ('queued','running','awaiting_approval')) OR
              (r.run_version=$5+1 AND r.status='cancelling'))`,
      [
        claim.orgId,
        claim.runId,
        claim.stepId,
        claim.sequence,
        claim.expectedVersion,
        claim.fence,
        leaseMs,
      ],
    );
    return result.rowCount === 1;
  }

  async checkpoint(
    tx: TenantSession,
    claim: StepClaim,
    input: {
      attemptId: string;
      text: string;
      reasoningSummary?: string | null;
      reasoningDurationMs?: number | null;
      streamGeneration?: number;
      streamEventId?: string | null;
      streamRevision?: number;
      streamResumable?: boolean;
    },
  ): Promise<boolean> {
    if (
      !validClaim(tx, claim) ||
      !uuid.safeParse(input.attemptId).success ||
      Buffer.byteLength(input.text, 'utf8') > 262144 ||
      Buffer.byteLength(input.reasoningSummary ?? '', 'utf8') > 16384 ||
      (input.reasoningDurationMs !== undefined &&
        input.reasoningDurationMs !== null &&
        (!Number.isSafeInteger(input.reasoningDurationMs) ||
          input.reasoningDurationMs < 0)) ||
      (input.streamGeneration !== undefined &&
        (!Number.isSafeInteger(input.streamGeneration) ||
          input.streamGeneration < 0)) ||
      (input.streamEventId != null && !/^\d+-\d+$/.test(input.streamEventId)) ||
      (input.streamRevision !== undefined &&
        (!Number.isSafeInteger(input.streamRevision) ||
          input.streamRevision < 0)) ||
      (input.streamResumable === true &&
        (!(input.streamGeneration && input.streamGeneration > 0) ||
          !input.streamEventId)) ||
      !(await this.lockResourceForRun(tx, claim.runId))
    )
      return false;
    if (!(await this.lockClaim(tx, claim))) return false;
    const { client } = requireSession(tx);
    const savepoint = 'ai_reasoning_checkpoint_pair';
    await client.query(`SAVEPOINT ${savepoint}`);
    try {
      const result = await client.query(
        `INSERT INTO app.ai_checkpoints(org_id,run_id,step_id,attempt_id,fence,text,reasoning_summary,reasoning_duration_ms,stream_generation,stream_event_id,stream_revision,stream_resumable)
       SELECT s.org_id,s.run_id,s.id,a.id,s.fence,$7
         ,$9,$10,$11,$12,$13,$14
       FROM app.ai_steps s JOIN app.ai_attempts a ON a.org_id=s.org_id AND a.step_id=s.id
       JOIN app.ai_runs r ON r.org_id=s.org_id AND r.id=s.run_id
       WHERE s.org_id=$1 AND s.run_id=$2 AND s.id=$3 AND s.sequence=$4 AND s.expected_version=$5
         AND s.fence=$6 AND s.state='claimed' AND s.lease_until>clock_timestamp()
         AND r.next_sequence=$4
         AND ((r.run_version=$5 AND r.status IN ('queued','running','awaiting_approval')) OR
              (r.run_version=$5+1 AND r.status='cancelling'))
         AND a.id=$8 AND a.fence=s.fence AND a.active=true
       ON CONFLICT(step_id,fence) DO UPDATE SET text=EXCLUDED.text,attempt_id=EXCLUDED.attempt_id,
         reasoning_summary=EXCLUDED.reasoning_summary,reasoning_duration_ms=EXCLUDED.reasoning_duration_ms,
         stream_generation=EXCLUDED.stream_generation,stream_event_id=EXCLUDED.stream_event_id,
         stream_revision=EXCLUDED.stream_revision,stream_resumable=EXCLUDED.stream_resumable,
         created_at=clock_timestamp()
         WHERE app.ai_checkpoints.attempt_id=EXCLUDED.attempt_id OR EXISTS (
           SELECT 1 FROM app.ai_attempts prior
           WHERE prior.org_id=app.ai_checkpoints.org_id AND prior.id=app.ai_checkpoints.attempt_id
             AND prior.active=false
         )
       RETURNING id`,
        [
          claim.orgId,
          claim.runId,
          claim.stepId,
          claim.sequence,
          claim.expectedVersion,
          claim.fence,
          input.text,
          input.attemptId,
          input.reasoningSummary ?? null,
          input.reasoningDurationMs ?? null,
          input.streamGeneration ?? 0,
          input.streamEventId ?? null,
          input.streamRevision ?? 0,
          input.streamResumable ?? false,
        ],
      );
      if (result.rowCount !== 1) {
        await client.query(`RELEASE SAVEPOINT ${savepoint}`);
        return false;
      }
      const persisted = await client.query(
        `UPDATE app.ai_runs r SET reasoning_summary=$3,reasoning_duration_ms=$4,
          stream_snapshot_generation=$10,stream_event_id=$11,stream_attempt_id=$12,
          stream_revision=$13,stream_resumable=$14,updated_at=clock_timestamp()
       WHERE r.org_id=$1 AND r.id=$2 AND EXISTS (
         SELECT 1 FROM app.ai_steps s JOIN app.ai_attempts a
           ON a.org_id=s.org_id AND a.step_id=s.id AND a.run_id=s.run_id
         WHERE s.org_id=$1 AND s.run_id=$2 AND s.id=$5 AND s.sequence=$6
           AND s.expected_version=$7 AND s.fence=$8 AND s.state='claimed'
           AND s.lease_until>clock_timestamp() AND a.id=$9 AND a.active=true
       )`,
        [
          claim.orgId,
          claim.runId,
          input.reasoningSummary ?? null,
          input.reasoningDurationMs ?? null,
          claim.stepId,
          claim.sequence,
          claim.expectedVersion,
          claim.fence,
          input.attemptId,
          input.streamGeneration ?? 0,
          input.streamEventId ?? null,
          input.attemptId,
          input.streamRevision ?? 0,
          input.streamResumable ?? false,
        ],
      );
      if (persisted.rowCount !== 1) {
        await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        await client.query(`RELEASE SAVEPOINT ${savepoint}`);
        return false;
      }
      await client.query(`RELEASE SAVEPOINT ${savepoint}`);
      return true;
    } catch (error) {
      await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
      await client.query(`RELEASE SAVEPOINT ${savepoint}`);
      throw error;
    }
  }

  async commitCancellation(
    tx: TenantSession,
    claim: StepClaim,
    text: string,
  ): Promise<boolean> {
    if (
      !validClaim(tx, claim) ||
      Buffer.byteLength(text, 'utf8') > 262144 ||
      !(await this.lockResourceForRun(tx, claim.runId)) ||
      !(await this.lockClaim(tx, claim))
    )
      return false;
    const { client } = requireSession(tx);
    const result = await client.query(
      `UPDATE app.ai_steps s SET state='committed',committed_text=$7,
       commit_data='{"outcome":"cancelled"}'::jsonb,lease_until=NULL,updated_at=clock_timestamp()
       FROM app.ai_runs r
       WHERE s.org_id=$1 AND s.run_id=$2 AND s.id=$3 AND s.sequence=$4
         AND s.expected_version=$5 AND s.fence=$6 AND s.state='claimed'
         AND s.lease_until>clock_timestamp() AND r.org_id=s.org_id AND r.id=s.run_id
         AND r.run_version=$5+1 AND r.next_sequence=$4 AND r.status='cancelling'`,
      [
        claim.orgId,
        claim.runId,
        claim.stepId,
        claim.sequence,
        claim.expectedVersion,
        claim.fence,
        text,
      ],
    );
    return result.rowCount === 1;
  }

  async commitExpiredCancellation(
    tx: TenantSession,
    claim: StepClaim,
    text: string,
  ): Promise<{ changed: boolean; unknownAttemptIds: string[] }> {
    if (
      !validClaim(tx, claim) ||
      Buffer.byteLength(text, 'utf8') > 262144 ||
      !(await this.lockResourceForRun(tx, claim.runId))
    )
      return { changed: false, unknownAttemptIds: [] };
    const { client, ctx } = requireSession(tx);
    const scope = buildAuthorizationPredicate(ctx);
    const result = await client.query(
      `UPDATE app.ai_steps s SET state='committed',committed_text=$7,
       commit_data='{"outcome":"cancelled"}'::jsonb,lease_until=NULL,updated_at=clock_timestamp()
       FROM app.ai_runs r
       WHERE s.org_id=$1 AND s.run_id=$2 AND s.id=$3 AND s.sequence=$4
         AND s.expected_version=$5 AND s.fence=$6 AND s.state='claimed'
         AND s.lease_until<=clock_timestamp() AND r.org_id=s.org_id AND r.id=s.run_id
         AND r.run_version=$5+1 AND r.next_sequence=$4 AND r.status='cancelling'`,
      [
        claim.orgId,
        claim.runId,
        claim.stepId,
        claim.sequence,
        claim.expectedVersion,
        claim.fence,
        text,
      ],
    );
    if (result.rowCount !== 1) return { changed: false, unknownAttemptIds: [] };
    const attempts = await client.query<{ id: string }>(
      `UPDATE app.ai_attempts SET active=false,outcome='unknown',settled_at=clock_timestamp()
       WHERE org_id=$1 AND step_id=$2 AND fence=$3 AND active=true RETURNING id`,
      [scope.orgId, claim.stepId, claim.fence],
    );
    return {
      changed: true,
      unknownAttemptIds: attempts.rows.map((row) => row.id),
    };
  }

  async commit(
    tx: TenantSession,
    claim: StepClaim,
    commit: StepCommit,
  ): Promise<boolean> {
    let data: string;
    try {
      data = JSON.stringify(commit.data);
    } catch {
      return false;
    }
    if (
      !validClaim(tx, claim) ||
      !['committed', 'awaiting_approval'].includes(commit.state) ||
      Buffer.byteLength(commit.text, 'utf8') > 262144 ||
      typeof data !== 'string' ||
      Buffer.byteLength(data, 'utf8') > 262144 ||
      !(await this.lockResourceForRun(tx, claim.runId)) ||
      !(await this.lockClaim(tx, claim))
    )
      return false;
    const { client } = requireSession(tx);
    const result = await client.query(
      `UPDATE app.ai_steps s SET state=$7,committed_text=$8,commit_data=$9::jsonb,
       lease_until=NULL,updated_at=clock_timestamp()
       FROM app.ai_runs r
       WHERE s.org_id=$1 AND s.run_id=$2 AND s.id=$3 AND s.sequence=$4 AND s.expected_version=$5
         AND s.fence=$6 AND s.state='claimed' AND s.lease_until>clock_timestamp()
         AND r.org_id=s.org_id AND r.id=s.run_id AND r.run_version=$5 AND r.next_sequence=$4
         AND r.status IN ('queued','running','awaiting_approval')`,
      [
        claim.orgId,
        claim.runId,
        claim.stepId,
        claim.sequence,
        claim.expectedVersion,
        claim.fence,
        commit.state,
        commit.text,
        data,
      ],
    );
    return result.rowCount === 1;
  }
}

function validTerminalReference(
  tx: TenantSession,
  reference: TerminalStreamReference,
): boolean {
  const { ctx } = requireSession(tx);
  return (
    uuid.safeParse(reference.runId).success &&
    uuid.safeParse(reference.orgId).success &&
    uuid.safeParse(reference.userId).success &&
    uuid.safeParse(reference.stepId).success &&
    reference.orgId === ctx.orgId &&
    reference.userId === ctx.userId &&
    Number.isSafeInteger(reference.sequence) &&
    reference.sequence > 0 &&
    Number.isSafeInteger(reference.expectedVersion) &&
    reference.expectedVersion > 0 &&
    Number.isSafeInteger(reference.fence) &&
    (reference.fence > 0 ||
      (reference.neutral === true && reference.fence === 0))
  );
}
