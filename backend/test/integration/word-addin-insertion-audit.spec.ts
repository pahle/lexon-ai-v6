import { createHash, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { AuditService } from '../../src/modules/audit/index.js';
import type { AddinInsertionDenialReason } from '../../src/modules/word-addin/index.js';
import {
  AddinInsertionService,
  insertionTargetFingerprint,
} from '../../src/modules/word-addin/addin-insertion.service.js';

// F19 task 10 insertion audit taxonomy: retrieval and denial write
// content-free audit rows through the production sink wiring — identifiers
// and byte counts only, precise internal reasons behind the uniform
// external rejection. The database validator rejects any content-carrying
// variant, so the taxonomy cannot silently regress.

const HASH = (text: string) =>
  createHash('sha256').update(text, 'utf8').digest('hex');

test('insertion retrieval and denial write content-free audit rows end-to-end', async ({
  services,
}) => {
  if (!services.appUrl) throw new Error('appUrl required');
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 5000,
  });
  try {
    const scenario = await createProjectScenario(pools);
    const caller = {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      sessionId: randomUUID(),
    };
    // Production-shape audit sink: AuditService.append inside withTenant —
    // identical semantics to the root-module wiring.
    const audit = {
      async retrieved(
        c: typeof caller,
        event: { operationId: string; runId: string; fragmentBytes: number },
      ) {
        await database.withTenant(c, async (tx) => {
          await new AuditService().append(tx, {
            version: 1,
            eventId: randomUUID(),
            occurredAt: new Date().toISOString(),
            type: 'word_addin.insertion_package_retrieved.v1',
            outcome: 'success',
            actorUserId: c.userId,
            subjectUserId: c.userId,
            sessionId: c.sessionId,
            orgId: c.orgId,
            metadata: {
              operationId: event.operationId,
              runId: event.runId,
              fragmentBytes: event.fragmentBytes,
            },
          });
        });
      },
      async denied(
        c: typeof caller,
        event: { reason: AddinInsertionDenialReason },
      ) {
        await database.withTenant(c, async (tx) => {
          await new AuditService().append(tx, {
            version: 1,
            eventId: randomUUID(),
            occurredAt: new Date().toISOString(),
            type: 'word_addin.insertion_package_denied.v1',
            outcome: 'failure',
            orgId: c.orgId,
            metadata: { reason: event.reason },
          });
        });
      },
    };

    const substitutionCanary = 'SUBSTITUTION-CANARY never in audit';
    const documentCanary = 'DOCUMENT-CANARY never in audit';
    const documentBytes = new TextEncoder().encode(documentCanary);
    const documentSha256 = createHash('sha256')
      .update(documentBytes)
      .digest('hex');
    const substitutions = [
      { find: substitutionCanary, replace: 'replacement', reason: 'fix' },
    ];
    const operationId = randomUUID();
    const runId = randomUUID();
    const service = new AddinInsertionService({
      editor: {
        applySuggestions: async () => ({
          bytes: documentBytes,
          revisionAnchor: 'anchor-1',
        }),
        buildFragment: async () => ({
          ooxml: '<w:p/>',
          bytes: 512,
          sha256: HASH('fragment'),
          revisionCount: 1,
        }),
      } as never,
      operations: {
        load: async () => ({
          id: operationId,
          orgId: scenario.orgId,
          runId,
          decision: 'approve',
          toolName: 'word_insertion',
          args: {
            documentId: randomUUID(),
            documentSha256,
            targetFingerprint: insertionTargetFingerprint(substitutions),
            substitutions,
          },
          snapshotHash: 'x',
        }),
      },
      documents: {
        load: async () => ({ bytes: documentBytes, snapshotHash: 'x' }),
      },
      authorFor: () => 'Lexon AI (on behalf of Test)',
      audit,
    });

    const fragment = await service.retrievePackage(caller, {
      runId,
      operationId,
    });
    expect(fragment.bytes).toBe(512);

    // Retrieval row: exact content-free shape.
    const retrievedRows = await pools.migrator.query(
      `SELECT type,metadata,org_id FROM ops.audit_events
       WHERE type='word_addin.insertion_package_retrieved.v1' AND org_id=$1`,
      [scenario.orgId],
    );
    const rows = (
      retrievedRows as { rows: Array<{ metadata: Record<string, unknown> }> }
    ).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.metadata).toEqual({
      operationId,
      runId,
      fragmentBytes: 512,
    });
    // The serialized audit surface carries neither substitution nor
    // document content anywhere.
    const allRows = await pools.migrator.query(
      'SELECT to_jsonb(a)::text AS serialized FROM ops.audit_events a WHERE org_id=$1',
      [scenario.orgId],
    );
    const serialized = JSON.stringify(
      (allRows as { rows: Array<{ serialized: string }> }).rows,
    );
    expect(serialized).not.toContain('SUBSTITUTION-CANARY');
    expect(serialized).not.toContain('DOCUMENT-CANARY');

    // Denial row: precise internal reason.
    await expect(
      service.retrievePackage(caller, { runId: randomUUID(), operationId }),
    ).rejects.toThrow('addin_insertion_unavailable');
    const denialRows = await pools.migrator.query(
      `SELECT metadata FROM ops.audit_events
       WHERE type='word_addin.insertion_package_denied.v1' AND org_id=$1`,
      [scenario.orgId],
    );
    const denials = (
      denialRows as { rows: Array<{ metadata: { reason: string } }> }
    ).rows;
    expect(denials).toHaveLength(1);
    expect(denials[0]!.metadata.reason).toBe('unapproved');

    // Outcome report row: the 0206 validator accepts the exact content-free
    // method/outcome/hash taxonomy and persists it through the production sink.
    await database.withTenant(caller, async (tx) => {
      await new AuditService().append(tx, {
        version: 1,
        eventId: randomUUID(),
        occurredAt: new Date().toISOString(),
        type: 'word_addin.insertion_outcome_reported.v1',
        outcome: 'success',
        actorUserId: caller.userId,
        subjectUserId: caller.userId,
        sessionId: caller.sessionId,
        orgId: caller.orgId,
        metadata: {
          operationId,
          runId,
          outcome: 'applied',
          method: 'ooxml_attributed',
          outcomeHash: HASH('outcome-report'),
        },
      });
    });
    const outcomeRows = await pools.migrator.query(
      `SELECT metadata FROM ops.audit_events
       WHERE type='word_addin.insertion_outcome_reported.v1' AND org_id=$1`,
      [scenario.orgId],
    );
    expect(
      (outcomeRows as { rows: Array<{ metadata: Record<string, unknown> }> })
        .rows[0]?.metadata,
    ).toEqual({
      operationId,
      runId,
      outcome: 'applied',
      method: 'ooxml_attributed',
      outcomeHash: HASH('outcome-report'),
    });
    const outcomeViolation = await pools.migrator
      .query(`SELECT auth.lexon_validate_audit($1::jsonb)`, [
        JSON.stringify({
          version: 1,
          eventId: randomUUID(),
          type: 'word_addin.insertion_outcome_reported.v1',
          occurredAt: new Date().toISOString(),
          outcome: 'success',
          actorUserId: caller.userId,
          subjectUserId: caller.userId,
          sessionId: caller.sessionId,
          orgId: scenario.orgId,
          metadata: {
            operationId,
            runId,
            outcome: 'applied',
            method: 'ooxml_attributed',
            outcomeHash: HASH('outcome-report'),
            replacementText: substitutionCanary,
          },
        }),
      ])
      .then(() => 'accepted')
      .catch((error: unknown) =>
        error instanceof Error && 'code' in error
          ? String(error.code)
          : 'error',
      );
    expect(outcomeViolation).toBe('23514');

    // Validator negative proof: a content-carrying variant can never land —
    // the database itself rejects metadata outside the exact allowlist.
    const violation = await pools.migrator
      .query(`SELECT auth.lexon_validate_audit($1::jsonb)`, [
        JSON.stringify({
          version: 1,
          eventId: randomUUID(),
          type: 'word_addin.insertion_package_retrieved.v1',
          occurredAt: new Date().toISOString(),
          outcome: 'success',
          actorUserId: caller.userId,
          subjectUserId: caller.userId,
          sessionId: caller.sessionId,
          orgId: scenario.orgId,
          metadata: {
            operationId,
            runId,
            fragmentBytes: 512,
            documentText: substitutionCanary,
          },
        }),
      ])
      .then(() => 'accepted')
      .catch((error: unknown) =>
        error instanceof Error && 'code' in error
          ? String(error.code)
          : 'error',
      );
    expect(violation).toBe('23514');
  } finally {
    await database.close();
    await pools.close();
  }
});
