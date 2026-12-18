import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { openBackendClient } from '../../src/infrastructure/db/testing/provision.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import {
  createTabularStructuredModelCaller,
  ModelAllowlistSchema,
} from '../../src/infrastructure/ai/index.js';
import { preflightOpenRouterPinnedRoute } from '../helpers/openrouter-route-preflight.js';
import { TabularStructuredRowExtractor } from '../../src/modules/tabular-review/tabular-structured-row-extractor.js';
import { TabularReviewRepository } from '../../src/modules/tabular-review/tabular-review.repository.js';
import { estimateTabularRun } from '../../src/modules/tabular-review/tabular-review-estimator.js';

const scripted = process.env.LEXON_TABULAR_CALIBRATION_SCRIPTED === '1';
const enabled = process.env.LEXON_REAL_TABULAR_CALIBRATION === '1' || scripted;

function percentError(actual: number, expected: number): number {
  return Number(
    ((Math.abs(actual - expected) / Math.max(expected, 1e-12)) * 100).toFixed(
      4,
    ),
  );
}

describe.skipIf(!enabled)('live tabular usage calibration', () => {
  test('compares the pre-run estimate with provider-settled usage', async ({
    services,
  }) => {
    if (!scripted) {
      if (!process.env.OPENROUTER_API_KEY)
        throw new Error('OPENROUTER_API_KEY is required');
      if (!process.env.LEXON_OPENROUTER_ZDR_ONLY_VERIFIED)
        throw new Error('Dated ZDR attestation is required');
      if (
        process.env.LEXON_REAL_EVAL_ALLOCATION_ATTESTED !==
        '0.10-usd-dedicated-no-other-consumers'
      )
        throw new Error(
          'Dedicated real-eval allocation attestation is required',
        );
    }
    const database = new TenantDatabase({
      appUrl: services.appUrl,
      poolMax: 2,
      statementTimeoutMs: 10000,
    });
    const migrator = await openBackendClient(services.migratorUrl);
    try {
      const orgId = randomUUID();
      const userId = randomUUID();
      const projectId = randomUUID();
      const documentId = randomUUID();
      const versionId = randomUUID();
      const digest = createHash('sha256')
        .update(`tabular-calibration-${versionId}`)
        .digest('hex');
      const documentText =
        'The synthetic supply agreement may be terminated by either party with thirty days written notice.';
      await migrator.query(
        `INSERT INTO auth."user"(id,name,email,email_verified,created_at,updated_at,onboarding_complete,pending_admin_activation)
           VALUES ($1,'Calibration user',$2,true,clock_timestamp(),clock_timestamp(),true,false)`,
        [userId, `${userId}@example.test`],
      );
      await migrator.query('BEGIN');
      await migrator.query(
        `INSERT INTO auth.organization(id,name,slug,created_at,kind,state)
           VALUES ($1,'Calibration team',$2,clock_timestamp(),'team','active')`,
        [orgId, `calibration-${randomUUID()}`],
      );
      await migrator.query(
        `INSERT INTO auth.member(organization_id,user_id,role,created_at)
           VALUES ($1,$2,'owner',clock_timestamp())`,
        [orgId, userId],
      );
      await migrator.query('COMMIT');
      await migrator.query(
        `INSERT INTO app.projects(id,org_id,owner_user_id,name,matter_number,practice_area)
           VALUES ($1,$2,$3,'Calibration matter','CAL-001','litigation')`,
        [projectId, orgId, userId],
      );
      await migrator.query(
        `INSERT INTO app.documents
             (org_id,id,project_id,uploaded_by_user_id,display_name)
           VALUES ($1,$2,$3,$4,'Calibration source.pdf')`,
        [orgId, documentId, projectId, userId],
      );
      await migrator.query(
        `INSERT INTO app.document_versions
             (org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,object_key,status,page_count,created_by_user_id,activated_at,processed_at)
           VALUES ($1,$2,$3,1,'Calibration source.pdf','application/pdf',$4,decode($5,'hex'),$6,'ready',1,$7,clock_timestamp(),clock_timestamp())`,
        [
          orgId,
          versionId,
          documentId,
          Buffer.byteLength(documentText, 'utf8'),
          digest,
          `synthetic/object/${versionId}`,
          userId,
        ],
      );
      await migrator.query(
        'UPDATE app.documents SET current_version_id=$2,version_count=1 WHERE org_id=$1 AND id=$3',
        [orgId, versionId, documentId],
      );
      await migrator.query(
        `INSERT INTO app.document_chunks
             (org_id,document_version_id,chunk_index,text,search_vector,anchor)
           VALUES ($1,$2,0,$3,to_tsvector('english',$3),'{}'::jsonb)`,
        [orgId, versionId, documentText],
      );

      const ctx = { orgId, userId };
      const repository = new TabularReviewRepository();
      const fixture = await database.withTenant(ctx, async (tx) => {
        const review = await repository.insertReview(tx, {
          name: 'Live usage calibration',
          matterId: projectId,
        });
        const column = await repository.insertColumn(tx, {
          reviewId: review.id,
          label: 'Termination',
          question: 'How can the agreement be terminated?',
          outputType: 'text',
          position: 0,
        });
        const row = await repository.insertRow(tx, {
          reviewId: review.id,
          documentVersionId: versionId,
          position: 0,
        });
        const rows = await repository.estimationRows(tx, review.id);
        const columns = await repository.columns(tx, review.id);
        const cells = await repository.cells(tx, review.id);
        const estimate = estimateTabularRun({
          rows,
          columns: columns.map((column) => ({
            ...column,
            modelOverride: column.modelOverride ?? undefined,
          })),
          cells,
          overwriteManualEdits: false,
        });
        const run = await repository.insertRun(tx, {
          id: randomUUID(),
          reviewId: review.id,
          generation: (await repository.latestRunGeneration(tx, review.id)) + 1,
          estimate,
        });
        await repository.markCellsForRun(tx, {
          reviewId: review.id,
          runId: run.id,
          overwriteManualEdits: false,
        });
        return { review, column, row, estimate, run };
      });

      const allowlist = ModelAllowlistSchema.parse(
        JSON.parse(
          readFileSync(
            new URL('../../config/model-allowlist.json', import.meta.url),
            'utf8',
          ),
        ),
      );
      if (!scripted) {
        const route = allowlist.models.find(
          (candidate) => candidate.id === 'openai/gpt-6-luna',
        );
        if (!route) throw new Error('Calibration model is not allowlisted');
        await preflightOpenRouterPinnedRoute({
          modelId: route.id,
          provider: route.provider,
        });
      }
      const caller = scripted
        ? {
            call: async () => ({
              output: {
                cell_000: {
                  value: 'With thirty days written notice',
                  citations: [
                    {
                      chunkIndex: 0,
                      page: null,
                      paragraph: null,
                      excerpt: 'thirty days written notice',
                    },
                  ],
                },
              },
              usage: {
                inputTokens: Math.round(
                  (fixture.estimate.estimatedInputTokensMin +
                    fixture.estimate.estimatedInputTokensMax) /
                    2,
                ),
                outputTokens: fixture.estimate.estimatedOutputTokens,
                cachedInputTokens: 0,
              },
              costUsd: (
                (fixture.estimate.estimatedCostUsdMin +
                  fixture.estimate.estimatedCostUsdMax) /
                2
              )
                .toFixed(9)
                .replace(/0+$/, '')
                .replace(/\.$/, ''),
              generationId: 'scripted-calibration-generation',
              provider: 'scripted',
            }),
          }
        : createTabularStructuredModelCaller({
            allowlist,
            key: process.env.OPENROUTER_API_KEY,
            attestation: process.env.LEXON_OPENROUTER_ZDR_ONLY_VERIFIED,
            priceCeiling: { prompt: 0.25, completion: 1 },
          });
      const extractor = new TabularStructuredRowExtractor(database, caller);
      await extractor.extractRow({
        orgId,
        userId,
        reviewId: fixture.review.id,
        runId: fixture.run.id,
        rowId: fixture.row.id,
        generation: fixture.run.generation,
        signal: AbortSignal.timeout(120_000),
      });

      const usage = await migrator.query<{
        outcome: string;
        estimated_input_tokens: number;
        reported_input_tokens: number | null;
        reported_output_tokens: number | null;
        cached_input_tokens: number | null;
        cost_usd: string | null;
        generation_id: string | null;
        observed_provider: string | null;
      }>(
        `SELECT outcome,estimated_input_tokens,reported_input_tokens,reported_output_tokens,
             cached_input_tokens,cost_usd::text,generation_id,observed_provider
           FROM app.usage_events WHERE org_id=$1 AND run_id=$2 AND profile_id='tabular-extraction'`,
        [orgId, fixture.run.id],
      );
      const event = usage.rows[0];
      if (!event) throw new Error('Calibration usage event missing');
      const cells = await migrator.query<{
        status: string;
        error_code: string | null;
      }>(
        `SELECT status,error_code FROM app.tabular_cells
           WHERE org_id=$1 AND review_id=$2 AND row_id=$3 AND column_id=$4`,
        [orgId, fixture.review.id, fixture.row.id, fixture.column.id],
      );
      const cell = cells.rows[0];
      if (!cell) throw new Error('Calibration cell missing');
      const actualInput = event.reported_input_tokens;
      const actualOutput = event.reported_output_tokens;
      const actualCost =
        event.cost_usd === null ? null : Number(event.cost_usd);
      const estimatedInputMidpoint =
        (fixture.estimate.estimatedInputTokensMin +
          fixture.estimate.estimatedInputTokensMax) /
        2;
      const estimatedCostMidpoint =
        (fixture.estimate.estimatedCostUsdMin +
          fixture.estimate.estimatedCostUsdMax) /
        2;
      const evidence = {
        schema: 'lexon-f13-tabular-usage-calibration-v1',
        mode: scripted ? 'scripted-fixture-validation' : 'live-provider',
        modelId: 'openai/gpt-6-luna',
        provider: event.observed_provider,
        generationIdPresent: event.generation_id !== null,
        estimate: {
          modelCalls: fixture.estimate.estimatedModelCalls,
          inputTokensMin: fixture.estimate.estimatedInputTokensMin,
          inputTokensMax: fixture.estimate.estimatedInputTokensMax,
          outputTokens: fixture.estimate.estimatedOutputTokens,
          costUsdMin: fixture.estimate.estimatedCostUsdMin,
          costUsdMax: fixture.estimate.estimatedCostUsdMax,
        },
        actual: {
          outcome: event.outcome,
          cellStatus: cell.status,
          cellErrorCode: cell.error_code,
          inputTokens: actualInput,
          outputTokens: actualOutput,
          cachedInputTokens: event.cached_input_tokens,
          costUsd: event.cost_usd,
        },
        calibration: {
          inputTokenPercentErrorFromMidpoint:
            actualInput === null
              ? null
              : percentError(actualInput, estimatedInputMidpoint),
          costPercentErrorFromMidpoint:
            actualCost === null
              ? null
              : percentError(actualCost, estimatedCostMidpoint),
          inputWithinEstimateRange:
            actualInput !== null &&
            actualInput >= fixture.estimate.estimatedInputTokensMin &&
            actualInput <= fixture.estimate.estimatedInputTokensMax,
          costWithinEstimateRange:
            actualCost !== null &&
            actualCost >= fixture.estimate.estimatedCostUsdMin &&
            actualCost <= fixture.estimate.estimatedCostUsdMax,
        },
      };
      mkdirSync('test-results/f13', { recursive: true });
      writeFileSync(
        'test-results/f13/tabular-usage-calibration.json',
        `${JSON.stringify(evidence, null, 2)}\n`,
      );

      expect(event.outcome).toBe('succeeded');
      expect(event.generation_id).toEqual(expect.any(String));
      expect(event.observed_provider).toEqual(expect.any(String));
      expect(actualInput).toEqual(expect.any(Number));
      expect(actualOutput).toEqual(expect.any(Number));
      expect(actualCost).toEqual(expect.any(Number));
      expect(evidence.calibration.costPercentErrorFromMidpoint).not.toBeNull();
      expect(
        evidence.calibration.costPercentErrorFromMidpoint!,
      ).toBeLessThanOrEqual(20);
    } finally {
      await database.close();
      await migrator.end();
    }
  }, 180_000);
});
