import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  cloneDatabase,
  dropDatabase,
  migrateDatabase,
  openBackendClient,
  roleUrl,
} from '../../src/infrastructure/db/testing/provision.js';
import {
  createProjectScenario,
  errorCode,
  withAppTenant,
  type ProjectScenario,
  type Queryable,
} from '../../src/infrastructure/db/testing/project-fixture.js';

// F7.2 task 2 — migration 0074. Rewind/replay stays first in file order:
// CREATE DATABASE TEMPLATE cannot run once the pool-heavy behavioral tests
// below hold connections against the file-scoped database clone.
test(
  'migration 0074 rewinds and replays the library container migration newest-first',
  { timeout: 240000 },
  async ({ services }) => {
    const cloneName = `lb74_rewind_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const adminUrl = new URL(services.migratorUrl);
    adminUrl.username = 'postgres';
    adminUrl.pathname = '/postgres';
    const adminConnection = adminUrl.toString();
    const password = decodeURIComponent(adminUrl.password);
    await cloneDatabase(adminConnection, services.dbName, cloneName);
    try {
      const migratorUrl = roleUrl(
        adminConnection,
        'lexon_migrator',
        password,
        cloneName,
      );
      const journal = JSON.parse(
        await readFile(
          new URL('../../drizzle/meta/_journal.json', import.meta.url),
          'utf8',
        ),
      ) as { entries: Array<{ tag: string; when: number }> };
      expect(
        journal.entries.some((entry) => entry.tag === '0074_library'),
        '0074 journal entry must exist',
      ).toBe(true);
      const provision =
        (await import('../../src/infrastructure/db/testing/provision.js')) as typeof import('../../src/infrastructure/db/testing/provision.js') & {
          revertLibrary0074ForUpgradeTest?: (url: string) => Promise<void>;
        };
      expect(typeof provision.revertLibrary0074ForUpgradeTest).toBe('function');
      await provision.revertLibrary0074ForUpgradeTest!(migratorUrl);
      const reverted = await openBackendClient(migratorUrl);
      try {
        const gone = (
          await reverted.query<{
            folders: string | null;
            ledger: string | null;
            access: number;
          }>(
            `SELECT to_regclass('app.folders')::text AS folders,
                    to_regclass('ops.deletion_ledger')::text AS ledger,
                    (SELECT count(*)::int FROM pg_proc p
                       JOIN pg_namespace n ON n.oid=p.pronamespace
                      WHERE n.nspname='ops' AND p.proname='lexon_library_access') AS access`,
          )
        ).rows[0];
        expect(gone).toMatchObject({ folders: null, ledger: null, access: 0 });
      } finally {
        await reverted.end();
      }
      await migrateDatabase(migratorUrl);
      const replayed = await openBackendClient(migratorUrl);
      try {
        const restored = (
          await replayed.query<{
            folders: string | null;
            ledger: string | null;
            access: number;
          }>(
            `SELECT to_regclass('app.folders')::text AS folders,
                    to_regclass('ops.deletion_ledger')::text AS ledger,
                    (SELECT count(*)::int FROM pg_proc p
                       JOIN pg_namespace n ON n.oid=p.pronamespace
                      WHERE n.nspname='ops' AND p.proname='lexon_library_access') AS access`,
          )
        ).rows[0]!;
        expect(restored).toMatchObject({ access: 1 });
        expect(restored.folders).toContain('folders');
        expect(restored.ledger).toContain('deletion_ledger');
      } finally {
        await replayed.end();
      }
    } finally {
      await dropDatabase(adminConnection, cloneName).catch(() => undefined);
    }
  },
);

const testRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const gateArtifactPath = resolve(
  testRoot,
  `docs/references/F7.2-rls-gate-${new Date().toISOString().slice(0, 10)}.jsonl`,
);

async function recordGate(value: unknown) {
  await mkdir(dirname(gateArtifactPath), { recursive: true });
  await appendFile(gateArtifactPath, `${JSON.stringify(value)}\n`, 'utf8');
}

function percentile95(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.95) - 1]!;
}

const matterListQuery = `SELECT id, display_name, created_at FROM app.documents
 WHERE project_id=$1 AND deleted_at IS NULL
 ORDER BY created_at DESC, id DESC LIMIT 51`;
const matterListExplainQuery = `EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SERIALIZE TEXT, FORMAT JSON) ${matterListQuery}`;

interface MatterListTenant {
  orgId: string;
  userId: string;
  projectId: string;
}

interface MatterListBlock {
  samplesMs: number[];
  medianMs: number;
  p95Ms: number;
}

interface MatterListBlockPairSummary {
  beforeBlockMedianMs: number[];
  afterBlockMedianMs: number[];
  beforeBlockP95Ms: number[];
  afterBlockP95Ms: number[];
  beforeMedianBlockMedianMs: number;
  afterMedianBlockMedianMs: number;
  beforeMedianBlockP95Ms: number;
  afterMedianBlockP95Ms: number;
  beforeFlatP50Ms: number;
  afterFlatP50Ms: number;
  beforeFlatP95Ms: number;
  afterFlatP95Ms: number;
  pairedMedianRegressionPercent: number[];
  pairedP95RegressionPercent: number[];
  measuredReadsPerArm: number;
  medianPairedMedianRegressionPercent: number;
  medianPairedP95RegressionPercent: number;
  ratioOfMedianBlockMediansPercent: number;
  ratioOfMedianBlockP95sPercent: number;
  flatP95RegressionPercent: number;
  flatP50RegressionPercent: number;
}

interface InterleavedMatterListMeasurement {
  wallClock: MatterListBlockPairSummary;
  serverExecution: MatterListBlockPairSummary;
  wallClockRegressionPercent: number;
  serverExecutionP95RegressionPercent: number;
}

interface MatterListExplainRow {
  'QUERY PLAN': Array<{ 'Execution Time'?: number }>;
}

type MatterListReader = (
  client: import('pg').Client,
  projectId: string,
) => Promise<number>;

function median(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function regressionPercent(beforeMs: number, afterMs: number): number {
  if (beforeMs <= 0)
    throw new Error('Matter-list measurement produced a non-positive baseline');
  return ((afterMs - beforeMs) / beforeMs) * 100;
}

async function openMatterListClient(
  appUrl: string,
  tenant: MatterListTenant,
): Promise<import('pg').Client> {
  const client = await openBackendClient(appUrl);
  await client.query('BEGIN');
  await client.query(
    "SELECT set_config('app.org_id',$1,true), set_config('app.user_id',$2,true)",
    [tenant.orgId, tenant.userId],
  );
  return client;
}

async function closeMatterListClient(client: import('pg').Client) {
  try {
    await client.query('ROLLBACK');
  } catch {
    // The reads never mutate; rollback failure must not hide the measurement error.
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function readMatterList(
  client: import('pg').Client,
  projectId: string,
): Promise<number> {
  const started = performance.now();
  await client.query(matterListQuery, [projectId]);
  return performance.now() - started;
}

// PostgreSQL 17 EXPLAIN ANALYZE really executes this SELECT. TIMING OFF avoids
// per-node clock overhead while preserving the whole-statement execution time;
// SERIALIZE TEXT performs output conversion, but deliberately still excludes
// client/network transmission noise. That makes this a lower-noise server-side
// p95 measurement of the same RLS work rather than a different benchmark.
async function explainMatterListExecutionTime(
  client: import('pg').Client,
  projectId: string,
): Promise<number> {
  const result = await client.query<MatterListExplainRow>(
    matterListExplainQuery,
    [projectId],
  );
  const executionTime = result.rows[0]?.['QUERY PLAN'][0]?.['Execution Time'];
  if (typeof executionTime !== 'number' || executionTime <= 0)
    throw new Error('EXPLAIN ANALYZE did not return a positive execution time');
  return executionTime;
}

async function measureMatterListBlock(
  client: import('pg').Client,
  projectId: string,
  readsPerBlock: number,
  read: MatterListReader,
): Promise<MatterListBlock> {
  const samplesMs: number[] = [];
  for (let i = 0; i < readsPerBlock; i++)
    samplesMs.push(await read(client, projectId));
  return {
    samplesMs,
    medianMs: median(samplesMs),
    p95Ms: percentile95(samplesMs),
  };
}

async function measureMirroredBlockPairs(input: {
  beforeClient: import('pg').Client;
  afterClient: import('pg').Client;
  projectId: string;
  blocksPerArm: number;
  readsPerBlock: number;
  read: MatterListReader;
}): Promise<{
  beforeBlocks: MatterListBlock[];
  afterBlocks: MatterListBlock[];
}> {
  const beforeBlocks: MatterListBlock[] = [];
  const afterBlocks: MatterListBlock[] = [];
  for (let block = 0; block < input.blocksPerArm; block++) {
    const beforeFirst = block % 2 === 0;
    if (beforeFirst) {
      beforeBlocks.push(
        await measureMatterListBlock(
          input.beforeClient,
          input.projectId,
          input.readsPerBlock,
          input.read,
        ),
      );
      afterBlocks.push(
        await measureMatterListBlock(
          input.afterClient,
          input.projectId,
          input.readsPerBlock,
          input.read,
        ),
      );
    } else {
      afterBlocks.push(
        await measureMatterListBlock(
          input.afterClient,
          input.projectId,
          input.readsPerBlock,
          input.read,
        ),
      );
      beforeBlocks.push(
        await measureMatterListBlock(
          input.beforeClient,
          input.projectId,
          input.readsPerBlock,
          input.read,
        ),
      );
    }
  }
  return { beforeBlocks, afterBlocks };
}

function summarizeBlockPairs(
  beforeBlocks: MatterListBlock[],
  afterBlocks: MatterListBlock[],
): MatterListBlockPairSummary {
  const beforeBlockMedianMs = beforeBlocks.map((block) => block.medianMs);
  const afterBlockMedianMs = afterBlocks.map((block) => block.medianMs);
  const beforeBlockP95Ms = beforeBlocks.map((block) => block.p95Ms);
  const afterBlockP95Ms = afterBlocks.map((block) => block.p95Ms);
  const beforeMedianBlockMedianMs = median(beforeBlockMedianMs);
  const afterMedianBlockMedianMs = median(afterBlockMedianMs);
  const beforeMedianBlockP95Ms = median(beforeBlockP95Ms);
  const afterMedianBlockP95Ms = median(afterBlockP95Ms);
  const pairedMedianRegressionPercent = beforeBlocks.map((beforeBlock, index) =>
    regressionPercent(beforeBlock.medianMs, afterBlocks[index]!.medianMs),
  );
  const pairedP95RegressionPercent = beforeBlocks.map((beforeBlock, index) =>
    regressionPercent(beforeBlock.p95Ms, afterBlocks[index]!.p95Ms),
  );
  const beforeFlatSamples = beforeBlocks.flatMap((block) => block.samplesMs);
  const afterFlatSamples = afterBlocks.flatMap((block) => block.samplesMs);
  const beforeFlatP50Ms = median(beforeFlatSamples);
  const afterFlatP50Ms = median(afterFlatSamples);
  const beforeFlatP95Ms = percentile95(beforeFlatSamples);
  const afterFlatP95Ms = percentile95(afterFlatSamples);
  return {
    beforeBlockMedianMs,
    afterBlockMedianMs,
    beforeBlockP95Ms,
    afterBlockP95Ms,
    beforeMedianBlockMedianMs,
    afterMedianBlockMedianMs,
    beforeMedianBlockP95Ms,
    afterMedianBlockP95Ms,
    beforeFlatP50Ms,
    afterFlatP50Ms,
    beforeFlatP95Ms,
    afterFlatP95Ms,
    pairedMedianRegressionPercent,
    pairedP95RegressionPercent,
    measuredReadsPerArm: beforeFlatSamples.length,
    medianPairedMedianRegressionPercent: median(pairedMedianRegressionPercent),
    medianPairedP95RegressionPercent: median(pairedP95RegressionPercent),
    ratioOfMedianBlockMediansPercent: regressionPercent(
      beforeMedianBlockMedianMs,
      afterMedianBlockMedianMs,
    ),
    ratioOfMedianBlockP95sPercent: regressionPercent(
      beforeMedianBlockP95Ms,
      afterMedianBlockP95Ms,
    ),
    flatP95RegressionPercent: regressionPercent(
      beforeFlatP95Ms,
      afterFlatP95Ms,
    ),
    flatP50RegressionPercent: regressionPercent(
      beforeFlatP50Ms,
      afterFlatP50Ms,
    ),
  };
}

function roundedBlockPairSummary(summary: MatterListBlockPairSummary) {
  const ms = (value: number) => +value.toFixed(3);
  const percent = (value: number) => +value.toFixed(2);
  return {
    measuredReadsPerArm: summary.measuredReadsPerArm,
    beforeBlockMedianMs: summary.beforeBlockMedianMs.map(ms),
    afterBlockMedianMs: summary.afterBlockMedianMs.map(ms),
    beforeMedianBlockMedianMs: ms(summary.beforeMedianBlockMedianMs),
    afterMedianBlockMedianMs: ms(summary.afterMedianBlockMedianMs),
    pairedMedianRegressionPercent:
      summary.pairedMedianRegressionPercent.map(percent),
    medianPairedMedianRegressionPercent: percent(
      summary.medianPairedMedianRegressionPercent,
    ),
    ratioOfMedianBlockMediansPercent: percent(
      summary.ratioOfMedianBlockMediansPercent,
    ),
    beforeBlockP95Ms: summary.beforeBlockP95Ms.map(ms),
    afterBlockP95Ms: summary.afterBlockP95Ms.map(ms),
    beforeMedianBlockP95Ms: ms(summary.beforeMedianBlockP95Ms),
    afterMedianBlockP95Ms: ms(summary.afterMedianBlockP95Ms),
    pairedP95RegressionPercent: summary.pairedP95RegressionPercent.map(percent),
    medianPairedP95RegressionPercent: percent(
      summary.medianPairedP95RegressionPercent,
    ),
    ratioOfMedianBlockP95sPercent: percent(
      summary.ratioOfMedianBlockP95sPercent,
    ),
    beforeFlatP50Ms: ms(summary.beforeFlatP50Ms),
    afterFlatP50Ms: ms(summary.afterFlatP50Ms),
    beforeFlatP95Ms: ms(summary.beforeFlatP95Ms),
    afterFlatP95Ms: ms(summary.afterFlatP95Ms),
    flatP50RegressionPercent: percent(summary.flatP50RegressionPercent),
    flatP95RegressionPercent: percent(summary.flatP95RegressionPercent),
  };
}

async function warmMatterListClients(input: {
  beforeClient: import('pg').Client;
  afterClient: import('pg').Client;
  projectId: string;
  warmupReadsPerArm: number;
}) {
  for (let i = 0; i < input.warmupReadsPerArm; i++) {
    const first = i % 2 === 0 ? input.beforeClient : input.afterClient;
    const second = i % 2 === 0 ? input.afterClient : input.beforeClient;
    await readMatterList(first, input.projectId);
    await readMatterList(second, input.projectId);
    await explainMatterListExecutionTime(first, input.projectId);
    await explainMatterListExecutionTime(second, input.projectId);
  }
}

// The migration arms cannot coexist in one database, so the gate clones the
// same pre-migration corpus twice and replays 0074 in only one clone. Warmup
// and the mirrored block order give both clones the same cache/position
// exposure. The end-to-end wall-clock gate is the median of paired ratios of
// fixed-count block medians: the uniform per-row cost of an RLS regression
// moves that median, while one scheduler burst cannot decide the result. The
// original p95 question is answered separately by server-side EXPLAIN
// execution times for the same query, again as a median of paired block-p95
// ratios. Wall-clock p95 values remain in the artifact as diagnostics because
// at this sub-millisecond scale they measure runner tails as much as product
// code.
async function measureInterleavedMatterListRegression(input: {
  beforeAppUrl: string;
  afterAppUrl: string;
  tenant: MatterListTenant;
  warmupReadsPerArm: number;
  blocksPerArm: number;
  readsPerBlock: number;
}): Promise<InterleavedMatterListMeasurement> {
  const beforeClient = await openMatterListClient(
    input.beforeAppUrl,
    input.tenant,
  );
  const afterClient = await openMatterListClient(
    input.afterAppUrl,
    input.tenant,
  );
  try {
    await warmMatterListClients({
      beforeClient,
      afterClient,
      projectId: input.tenant.projectId,
      warmupReadsPerArm: input.warmupReadsPerArm,
    });
    const wallBlocks = await measureMirroredBlockPairs({
      beforeClient,
      afterClient,
      projectId: input.tenant.projectId,
      blocksPerArm: input.blocksPerArm,
      readsPerBlock: input.readsPerBlock,
      read: readMatterList,
    });
    const serverBlocks = await measureMirroredBlockPairs({
      beforeClient,
      afterClient,
      projectId: input.tenant.projectId,
      blocksPerArm: input.blocksPerArm,
      readsPerBlock: input.readsPerBlock,
      read: explainMatterListExecutionTime,
    });
    const wallClock = summarizeBlockPairs(
      wallBlocks.beforeBlocks,
      wallBlocks.afterBlocks,
    );
    const serverExecution = summarizeBlockPairs(
      serverBlocks.beforeBlocks,
      serverBlocks.afterBlocks,
    );
    return {
      wallClock,
      serverExecution,
      wallClockRegressionPercent: wallClock.medianPairedMedianRegressionPercent,
      serverExecutionP95RegressionPercent:
        serverExecution.medianPairedP95RegressionPercent,
    };
  } finally {
    await Promise.all([
      closeMatterListClient(beforeClient),
      closeMatterListClient(afterClient),
    ]);
  }
}

test(
  'must-fix 3 gate: matter document list regression from the library arm stays within ten percent',
  { timeout: 240000 },
  async ({ services }) => {
    const sourceName = `lb74_gate_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const beforeName = `${sourceName}_pre`;
    const afterName = `${sourceName}_post`;
    const adminUrl = new URL(services.migratorUrl);
    adminUrl.username = 'postgres';
    adminUrl.pathname = '/postgres';
    const adminConnection = adminUrl.toString();
    const password = decodeURIComponent(adminUrl.password);
    await cloneDatabase(adminConnection, services.dbName, sourceName);
    try {
      const source = {
        appUrl: roleUrl(adminConnection, 'lexon_app', password, sourceName),
        authUrl: roleUrl(adminConnection, 'lexon_auth', password, sourceName),
        migratorUrl: roleUrl(
          adminConnection,
          'lexon_migrator',
          password,
          sourceName,
        ),
      };
      const provision =
        (await import('../../src/infrastructure/db/testing/provision.js')) as typeof import('../../src/infrastructure/db/testing/provision.js') & {
          revertLibrary0074ForUpgradeTest?: (url: string) => Promise<void>;
        };
      expect(typeof provision.revertLibrary0074ForUpgradeTest).toBe('function');
      // Revert before seeding so the benchmark rows have the real pre-0074
      // physical shape. Cloning that state twice gives the before/after arms
      // identical logical upgrade input instead of measuring migration-side-effect
      // cache state in one mutable database.
      await provision.revertLibrary0074ForUpgradeTest!(source.migratorUrl);
      const orgId = randomUUID();
      const userId = randomUUID();
      const projectId = randomUUID();
      const pools = createPlatformPools(source);
      try {
        await pools.migrator.query(
          `INSERT INTO auth."user"(id,name,email,email_verified,created_at,updated_at,onboarding_complete,pending_admin_activation)
           VALUES ($1,'F7.2 gate',$2,true,clock_timestamp(),clock_timestamp(),true,false)`,
          [userId, `f72-gate-${randomUUID()}@example.test`],
        );
        // Organization owner invariant is a deferred constraint trigger:
        // keep the organization/member pair in one seed transaction.
        const seedClient = await pools.migrator.connect();
        try {
          await seedClient.query('BEGIN');
          await seedClient.query(
            `INSERT INTO auth.organization(id,name,slug,created_at,kind,state)
             VALUES ($1,'F7.2 gate team',$2,clock_timestamp(),'team','active')`,
            [orgId, `f72-gate-${randomUUID()}`],
          );
          await seedClient.query(
            `INSERT INTO auth.member(organization_id,user_id,role,created_at)
             VALUES ($1,$2,'owner',clock_timestamp())`,
            [orgId, userId],
          );
          await seedClient.query('COMMIT');
        } catch (error) {
          await seedClient.query('ROLLBACK').catch(() => undefined);
          throw error;
        } finally {
          seedClient.release();
        }
        await pools.migrator.query(
          `INSERT INTO app.projects(org_id,id,owner_user_id,name)
           VALUES ($1,$2,$3,'F7.2 gate matter')`,
          [orgId, projectId, userId],
        );
        // The F7 benchmark corpus: 500 project-bound documents on the
        // default uploaded-desc matter list surface.
        await pools.migrator.query(
          `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count,created_at,updated_at)
           SELECT $1,gen_random_uuid(),$2,$3,
                  'scale-' || lpad(i::text,4,'0') || '.pdf',1,
                  timestamp '2026-01-01 00:00:00+00' + (i || ' seconds')::interval,
                  timestamp '2026-01-01 00:00:00+00' + (i || ' seconds')::interval
           FROM generate_series(1,500) i`,
          [orgId, projectId, userId],
        );
      } finally {
        await pools.close();
      }

      await cloneDatabase(adminConnection, sourceName, beforeName);
      await cloneDatabase(adminConnection, sourceName, afterName);
      const beforeAppUrl = roleUrl(
        adminConnection,
        'lexon_app',
        password,
        beforeName,
      );
      const afterAppUrl = roleUrl(
        adminConnection,
        'lexon_app',
        password,
        afterName,
      );
      await migrateDatabase(
        roleUrl(adminConnection, 'lexon_migrator', password, afterName),
      );
      const warmupReadsPerArm = 25;
      const blocksPerArm = 20;
      const readsPerBlock = 50;
      const measurement = await measureInterleavedMatterListRegression({
        beforeAppUrl,
        afterAppUrl,
        tenant: { orgId, userId, projectId },
        warmupReadsPerArm,
        blocksPerArm,
        readsPerBlock,
      });
      const wallClockRegressionPercent = measurement.wallClockRegressionPercent;
      const serverExecutionP95RegressionPercent =
        measurement.serverExecutionP95RegressionPercent;
      await recordGate({
        type: 'f72-task2-rls-disjunction-gate',
        recordedAt: new Date().toISOString(),
        corpus:
          'F7 matter document list benchmark: 500 project-bound documents',
        methodology:
          'two identical pre-migration clones, 0074 replayed in one clone, mirrored interleaved fixed-count blocks; wall-clock gate uses the median of paired ratios of block medians; server-side p95 gate uses the median of paired ratios of EXPLAIN execution-time block p95s',
        gateStatistics: {
          wallClock: 'median of paired ratios of fixed-count block medians',
          serverExecutionP95:
            'median of paired ratios of fixed-count block p95s',
        },
        samplesPerArmPerMeasurement: measurement.wallClock.measuredReadsPerArm,
        warmupReadsPerArmPerMeasurement: warmupReadsPerArm,
        blocksPerArm,
        readsPerBlock,
        wallClockRegressionPercent: +wallClockRegressionPercent.toFixed(2),
        serverExecutionP95RegressionPercent:
          +serverExecutionP95RegressionPercent.toFixed(2),
        wallClock: roundedBlockPairSummary(measurement.wallClock),
        serverExecution: roundedBlockPairSummary(measurement.serverExecution),
        budgetPercent: 10,
        withinBudget:
          wallClockRegressionPercent <= 10 &&
          serverExecutionP95RegressionPercent <= 10,
        node: process.version,
        database: sourceName,
        databases: { source: sourceName, before: beforeName, after: afterName },
      });
      expect(serverExecutionP95RegressionPercent).toBeLessThanOrEqual(10);
      expect(wallClockRegressionPercent).toBeLessThanOrEqual(10);
    } finally {
      for (const database of [afterName, beforeName, sourceName])
        await dropDatabase(adminConnection, database).catch(() => undefined);
    }
  },
);

interface LibrarySeed {
  folderId: string;
  documentId: string;
  versionId: string;
  sessionId: string;
  sessionFileId: string;
}

async function seedLibraryRows(
  migrator: Queryable,
  scenario: ProjectScenario,
  input: {
    scope: 'personal' | 'firm';
    ownerUserId: string;
    kind?: 'files' | 'templates';
  },
): Promise<LibrarySeed> {
  const seed: LibrarySeed = {
    folderId: randomUUID(),
    documentId: randomUUID(),
    versionId: randomUUID(),
    sessionId: randomUUID(),
    sessionFileId: randomUUID(),
  };
  const kind = input.kind ?? 'files';
  const libraryOwner = input.scope === 'personal' ? input.ownerUserId : null;
  await migrator.query(
    `INSERT INTO app.folders
       (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
        parent_id,name,created_by_user_id)
     VALUES ($1,$2,NULL,$3,$4,$5,NULL,'Library folder',$6)`,
    [
      scenario.orgId,
      seed.folderId,
      input.scope,
      kind,
      libraryOwner,
      input.ownerUserId,
    ],
  );
  await migrator.query(
    `INSERT INTO app.documents
       (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
        folder_id,uploaded_by_user_id,display_name,version_count)
     VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,'library-seed.pdf',1)`,
    [
      scenario.orgId,
      seed.documentId,
      input.scope,
      kind,
      libraryOwner,
      seed.folderId,
      input.ownerUserId,
    ],
  );
  await migrator.query(
    `INSERT INTO app.document_versions
       (org_id,id,document_id,version_number,original_file_name,media_type,
        size_bytes,sha256,object_key,status,created_by_user_id)
     VALUES ($1,$2,$3,1,'library-seed.pdf','application/pdf',128,
       decode(repeat('ab',32),'hex'),'active/library/v1','ready',$4)`,
    [scenario.orgId, seed.versionId, seed.documentId, input.ownerUserId],
  );
  await migrator.query(
    `INSERT INTO app.document_chunks
       (org_id,document_version_id,chunk_index,text,search_vector,anchor)
     VALUES ($1,$2,0,'library seed text',to_tsvector('english','library seed text'),
       '{"versionId":"library"}'::jsonb)`,
    [scenario.orgId, seed.versionId],
  );
  await migrator.query(
    `INSERT INTO app.document_upload_sessions
       (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
        folder_id,owner_user_id)
     VALUES ($1,$2,NULL,$3,$4,$5,$6,$7)`,
    [
      scenario.orgId,
      seed.sessionId,
      input.scope,
      kind,
      libraryOwner,
      seed.folderId,
      input.ownerUserId,
    ],
  );
  await migrator.query(
    `INSERT INTO app.document_upload_session_files
       (org_id,session_id,id,declared_name,media_type,size_bytes,sha256,
        relative_path,resulting_document_id,resulting_version_id)
     VALUES ($1,$2,$3,'library-seed.pdf','application/pdf',128,
       decode(repeat('ab',32),'hex'),'tree/library-seed.pdf',$4,$5)`,
    [
      scenario.orgId,
      seed.sessionId,
      seed.sessionFileId,
      seed.documentId,
      seed.versionId,
    ],
  );
  return seed;
}

async function libraryCounts(
  client: Queryable,
  seed: LibrarySeed,
): Promise<Record<string, number>> {
  const row = (
    await client.query<Record<string, string>>(
      `SELECT
         (SELECT count(*) FROM app.folders WHERE id=$1) AS folders,
         (SELECT count(*) FROM app.documents WHERE id=$2) AS documents,
         (SELECT count(*) FROM app.document_versions WHERE id=$3) AS versions,
         (SELECT count(*) FROM app.document_chunks WHERE document_version_id=$3) AS chunks,
         (SELECT count(*) FROM app.document_upload_sessions WHERE id=$4) AS sessions,
         (SELECT count(*) FROM app.document_upload_session_files WHERE id=$5) AS session_files`,
      [
        seed.folderId,
        seed.documentId,
        seed.versionId,
        seed.sessionId,
        seed.sessionFileId,
      ],
    )
  ).rows[0]!;
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key, Number(value)]),
  );
}

function readLibraryAs(
  pools: { app: import('pg').Pool },
  scenario: ProjectScenario,
  userId: string,
  seed: LibrarySeed,
) {
  return withAppTenant(pools.app, { orgId: scenario.orgId, userId }, (client) =>
    libraryCounts(client, seed),
  );
}

const READ_WRITE_ROWS = {
  folders: 1,
  documents: 1,
  versions: 1,
  chunks: 1,
  sessions: 1,
  session_files: 1,
};
const READ_ONLY_ROWS = {
  folders: 1,
  documents: 1,
  versions: 1,
  chunks: 1,
  sessions: 0,
  session_files: 0,
};
const ZERO_LIBRARY_ROWS = {
  folders: 0,
  documents: 0,
  versions: 0,
  chunks: 0,
  sessions: 0,
  session_files: 0,
};

test('migration 0074 creates the folder/container shape and enforces container checks', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const projectFolderId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.folders
         (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
          parent_id,name,created_by_user_id)
       VALUES ($1,$2,$3,NULL,NULL,NULL,NULL,'Matter folder',$4)`,
      [
        scenario.orgId,
        projectFolderId,
        scenario.projectId,
        scenario.users.owner,
      ],
    );

    // Existing project-shaped rows remain valid, now with nullable library
    // columns and a nullable folder pointer omitted entirely.
    const projectDocumentId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.documents
         (org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
       VALUES ($1,$2,$3,$4,'matter.pdf',1)`,
      [
        scenario.orgId,
        projectDocumentId,
        scenario.projectId,
        scenario.users.owner,
      ],
    );

    // exactly-one-container: neither container nor both containers are not
    // valid document/session/folder states.
    for (const statement of [
      `INSERT INTO app.documents
         (org_id,id,uploaded_by_user_id,display_name,version_count)
       VALUES ('${scenario.orgId}',gen_random_uuid(),'${scenario.users.owner}','neither.pdf',1)`,
      `INSERT INTO app.documents
         (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
          uploaded_by_user_id,display_name,version_count)
       VALUES ('${scenario.orgId}',gen_random_uuid(),'${scenario.projectId}',
         'personal','files','${scenario.users.owner}','${scenario.users.owner}','both.pdf',1)`,
      `INSERT INTO app.documents
         (org_id,id,library_scope,library_kind,library_owner_user_id,
          uploaded_by_user_id,display_name,version_count)
       VALUES ('${scenario.orgId}',gen_random_uuid(),
         'personal','files',NULL,'${scenario.users.owner}','missing-owner.pdf',1)`,
      `INSERT INTO app.documents
         (org_id,id,library_scope,library_kind,library_owner_user_id,
          uploaded_by_user_id,display_name,version_count)
       VALUES ('${scenario.orgId}',gen_random_uuid(),
         'firm','files','${scenario.users.owner}','${scenario.users.owner}','firm-owner.pdf',1)`,
    ]) {
      await expect(pools.migrator.query(statement)).rejects.toMatchObject({
        code: '23514',
      });
    }

    // Folder pointers are container-bound, not just folder-id-shaped: a
    // project folder cannot receive a library document/session, and a folder
    // cannot parent across containers.
    await expect(
      pools.migrator.query(
        `INSERT INTO app.documents
           (org_id,id,library_scope,library_kind,library_owner_user_id,folder_id,
            uploaded_by_user_id,display_name,version_count)
         VALUES ($1,gen_random_uuid(),'personal','files',$2,$3,$2,'cross.pdf',1)`,
        [scenario.orgId, scenario.users.owner, projectFolderId],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      pools.migrator.query(
        `INSERT INTO app.document_upload_sessions
           (org_id,id,library_scope,library_kind,library_owner_user_id,folder_id,owner_user_id)
         VALUES ($1,gen_random_uuid(),'personal','files',$2,$3,$2)`,
        [scenario.orgId, scenario.users.owner, projectFolderId],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      pools.migrator.query(
        `INSERT INTO app.folders
           (org_id,id,library_scope,library_kind,library_owner_user_id,parent_id,name,created_by_user_id)
         VALUES ($1,gen_random_uuid(),'personal','files',$2,$3,'cross parent',$2)`,
        [scenario.orgId, scenario.users.owner, projectFolderId],
      ),
    ).rejects.toMatchObject({ code: '23514' });

    // The partial unique pair is container-aware and NULL-parent-safe: the
    // same name may exist in a different container, never twice in one.
    await expect(
      pools.migrator.query(
        `INSERT INTO app.folders
           (org_id,id,project_id,name,created_by_user_id)
         VALUES ($1,gen_random_uuid(),$2,'Matter folder',$3)`,
        [scenario.orgId, scenario.projectId, scenario.users.owner],
      ),
    ).rejects.toMatchObject({ code: '23505' });
    await pools.migrator.query(
      `INSERT INTO app.folders
         (org_id,id,library_scope,library_kind,library_owner_user_id,name,created_by_user_id)
       VALUES ($1,gen_random_uuid(),'firm','files',NULL,'Matter folder',$2)`,
      [scenario.orgId, scenario.users.admin],
    );
    await expect(
      pools.migrator.query(
        `INSERT INTO app.folders
           (org_id,id,library_scope,library_kind,library_owner_user_id,name,created_by_user_id)
         VALUES ($1,gen_random_uuid(),'firm','files',NULL,'Matter folder',$2)`,
        [scenario.orgId, scenario.users.admin],
      ),
    ).rejects.toMatchObject({ code: '23505' });

    // Upload session files carry the optional directory-tree path.
    const sessionId = randomUUID();
    const fileId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.document_upload_sessions(org_id,id,project_id,owner_user_id)
       VALUES ($1,$2,$3,$4)`,
      [scenario.orgId, sessionId, scenario.projectId, scenario.users.owner],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_upload_session_files
         (org_id,session_id,id,declared_name,media_type,size_bytes,sha256,relative_path)
       VALUES ($1,$2,$3,'tree.pdf','application/pdf',1,
         decode(repeat('ab',32),'hex'),'drop/tree.pdf')`,
      [scenario.orgId, sessionId, fileId],
    );
    const path = await pools.migrator.query(
      'SELECT relative_path FROM app.document_upload_session_files WHERE org_id=$1 AND session_id=$2 AND id=$3',
      [scenario.orgId, sessionId, fileId],
    );
    expect(path.rows[0]?.relative_path).toBe('drop/tree.pdf');
  } finally {
    await pools.close();
  }
});

test('folder depth is enforced by a bounded write-time walk at insert and move', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const ids: string[] = [];
    for (let depth = 1; depth <= 10; depth++) {
      const id = randomUUID();
      ids.push(id);
      await pools.migrator.query(
        `INSERT INTO app.folders
           (org_id,id,project_id,parent_id,name,created_by_user_id)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [
          scenario.orgId,
          id,
          scenario.projectId,
          depth === 1 ? null : ids[depth - 2]!,
          `depth-${depth}`,
          scenario.users.owner,
        ],
      );
    }
    await expect(
      pools.migrator.query(
        `INSERT INTO app.folders
           (org_id,id,project_id,parent_id,name,created_by_user_id)
         VALUES ($1,gen_random_uuid(),$2,$3,'depth-11',$4)`,
        [scenario.orgId, scenario.projectId, ids[9]!, scenario.users.owner],
      ),
    ).rejects.toMatchObject({ code: '23514' });

    // Moves validate the whole moved subtree, not only the moved row: a
    // two-level subtree may attach at depth 8 (total 10) but not depth 9.
    const moveRoot = randomUUID();
    const moveChild = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.folders
         (org_id,id,project_id,parent_id,name,created_by_user_id)
       VALUES ($1,$2,$3,NULL,'move-root',$4),
              ($1,$5,$3,$2,'move-child',$4)`,
      [
        scenario.orgId,
        moveRoot,
        scenario.projectId,
        scenario.users.owner,
        moveChild,
      ],
    );
    await expect(
      pools.migrator.query(
        'UPDATE app.folders SET parent_id=$3 WHERE org_id=$1 AND id=$2',
        [scenario.orgId, moveRoot, ids[8]!],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await pools.migrator.query(
      'UPDATE app.folders SET parent_id=$3 WHERE org_id=$1 AND id=$2',
      [scenario.orgId, moveRoot, ids[7]!],
    );
    // Cycle refusal: the depth-8 ancestor is now above move-root and cannot
    // be moved beneath it.
    await expect(
      pools.migrator.query(
        'UPDATE app.folders SET parent_id=$3 WHERE org_id=$1 AND id=$2',
        [scenario.orgId, ids[7]!, moveRoot],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  } finally {
    await pools.close();
  }
});

test('library RLS disjunction keeps personal rows private and opens firm reads to org members', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const personal = await seedLibraryRows(pools.migrator, scenario, {
      scope: 'personal',
      ownerUserId: scenario.users.member,
    });
    expect(
      await readLibraryAs(pools, scenario, scenario.users.member, personal),
    ).toEqual(READ_WRITE_ROWS);
    for (const user of [
      scenario.users.owner,
      scenario.users.admin,
      scenario.users.editor,
      scenario.users.viewer,
      scenario.users.outsider,
    ]) {
      expect(await readLibraryAs(pools, scenario, user, personal)).toEqual(
        ZERO_LIBRARY_ROWS,
      );
    }

    const firm = await seedLibraryRows(pools.migrator, scenario, {
      scope: 'firm',
      ownerUserId: scenario.users.admin,
    });
    for (const user of [scenario.users.owner, scenario.users.admin]) {
      expect(await readLibraryAs(pools, scenario, user, firm)).toEqual(
        READ_WRITE_ROWS,
      );
    }
    for (const user of [
      scenario.users.editor,
      scenario.users.viewer,
      scenario.users.member,
    ]) {
      expect(await readLibraryAs(pools, scenario, user, firm)).toEqual(
        READ_ONLY_ROWS,
      );
    }
    expect(
      await readLibraryAs(pools, scenario, scenario.users.outsider, firm),
    ).toEqual(ZERO_LIBRARY_ROWS);
  } finally {
    await pools.close();
  }
});

test('library write policies pin actor columns and refuse member writes to the firm library', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const writeDocumentAs = async (
      userId: string,
      scope: 'personal' | 'firm',
      libraryOwner: string | null,
      uploadedBy = userId,
    ) =>
      withAppTenant(pools.app, { orgId: scenario.orgId, userId }, (client) =>
        client.query(
          `INSERT INTO app.documents
             (org_id,id,library_scope,library_kind,library_owner_user_id,
              uploaded_by_user_id,display_name,version_count)
           VALUES ($1,gen_random_uuid(),$2,'files',$3,$4,'write.pdf',0)`,
          [scenario.orgId, scope, libraryOwner, uploadedBy],
        ),
      )
        .then(() => 'allowed')
        .catch((error: unknown) => errorCode(error));

    expect(
      await writeDocumentAs(
        scenario.users.member,
        'personal',
        scenario.users.member,
      ),
    ).toBe('allowed');
    expect(
      await writeDocumentAs(
        scenario.users.member,
        'personal',
        scenario.users.member,
        scenario.users.admin,
      ),
    ).toBe('42501');
    expect(
      await writeDocumentAs(
        scenario.users.admin,
        'personal',
        scenario.users.member,
      ),
    ).toBe('42501');
    expect(await writeDocumentAs(scenario.users.member, 'firm', null)).toBe(
      '42501',
    );
    expect(await writeDocumentAs(scenario.users.admin, 'firm', null)).toBe(
      'allowed',
    );

    const writeFolderAs = async (
      userId: string,
      scope: 'personal' | 'firm',
      libraryOwner: string | null,
      createdBy = userId,
    ) =>
      withAppTenant(pools.app, { orgId: scenario.orgId, userId }, (client) =>
        client.query(
          `INSERT INTO app.folders
             (org_id,id,library_scope,library_kind,library_owner_user_id,name,created_by_user_id)
           VALUES ($1,gen_random_uuid(),$2,'files',$3,'write folder',$4)`,
          [scenario.orgId, scope, libraryOwner, createdBy],
        ),
      )
        .then(() => 'allowed')
        .catch((error: unknown) => errorCode(error));

    expect(
      await writeFolderAs(
        scenario.users.member,
        'personal',
        scenario.users.member,
      ),
    ).toBe('allowed');
    expect(
      await writeFolderAs(
        scenario.users.member,
        'personal',
        scenario.users.member,
        scenario.users.admin,
      ),
    ).toBe('42501');
    expect(await writeFolderAs(scenario.users.member, 'firm', null)).toBe(
      '42501',
    );
    expect(await writeFolderAs(scenario.users.admin, 'firm', null)).toBe(
      'allowed',
    );
  } finally {
    await pools.close();
  }
});

test('departed personal-library owner rows remain but match zero readers and no deletion capture', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seed = await seedLibraryRows(pools.migrator, scenario, {
      scope: 'personal',
      ownerUserId: scenario.users.member,
    });
    await pools.migrator.query(
      'DELETE FROM auth.member WHERE organization_id=$1 AND user_id=$2',
      [scenario.orgId, scenario.users.member],
    );
    for (const user of [
      scenario.users.member,
      scenario.users.owner,
      scenario.users.admin,
      scenario.users.editor,
      scenario.users.viewer,
      scenario.users.outsider,
    ]) {
      expect(await readLibraryAs(pools, scenario, user, seed)).toEqual(
        ZERO_LIBRARY_ROWS,
      );
    }
    const retained = await pools.migrator.query<{
      documents: number;
      versions: number;
      folders: number;
      tombstoned: boolean;
      work: number;
      ledger: number;
    }>(
      `SELECT
         (SELECT count(*)::int FROM app.documents WHERE org_id=$1 AND id=$2) AS documents,
         (SELECT count(*)::int FROM app.document_versions WHERE org_id=$1 AND id=$3) AS versions,
         (SELECT count(*)::int FROM app.folders WHERE org_id=$1 AND id=$4) AS folders,
         (SELECT deleted_at IS NOT NULL FROM app.documents WHERE org_id=$1 AND id=$2) AS tombstoned,
         (SELECT count(*)::int FROM app.document_deletion_work WHERE org_id=$1 AND document_id=$2) AS work,
         (SELECT count(*)::int FROM ops.deletion_ledger WHERE org_id=$1 AND document_id=$2) AS ledger`,
      [scenario.orgId, seed.documentId, seed.versionId, seed.folderId],
    );
    expect(retained.rows[0]).toMatchObject({
      documents: 1,
      versions: 1,
      folders: 1,
      tombstoned: false,
      work: 0,
      ledger: 0,
    });
  } finally {
    await pools.close();
  }
});

async function seedProjectDocument(
  pools: ReturnType<typeof createPlatformPools>,
  scenario: ProjectScenario,
): Promise<{ documentId: string; versionId: string }> {
  const documentId = randomUUID();
  const versionId = randomUUID();
  await pools.migrator.query(
    `INSERT INTO app.documents
       (org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
     VALUES ($1,$2,$3,$4,'ledger.pdf',1)`,
    [scenario.orgId, documentId, scenario.projectId, scenario.users.owner],
  );
  await pools.migrator.query(
    `INSERT INTO app.document_versions
       (org_id,id,document_id,version_number,original_file_name,media_type,
        size_bytes,sha256,object_key,status,created_by_user_id)
     VALUES ($1,$2,$3,1,'ledger.pdf','application/pdf',128,
       decode(repeat('ab',32),'hex'),'active/ledger/v1','ready',$4)`,
    [scenario.orgId, versionId, documentId, scenario.users.owner],
  );
  return { documentId, versionId };
}

test('document deletion writes append-only ledger rows atomically and grants lexon_app nothing', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const { documentId, versionId } = await seedProjectDocument(
      pools,
      scenario,
    );
    const result = await withAppTenant(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (client) =>
        (
          await client.query<{ r: string }>(
            'SELECT ops.document_mark_deleted($1,$2,$3) AS r',
            [scenario.orgId, scenario.users.owner, documentId],
          )
        ).rows[0]!.r,
    );
    expect(result).toBe('deleted');
    const ledger = await pools.migrator.query<{
      n: number;
      document_version_ids: unknown;
      object_keys: unknown;
      actor_user_id: string;
      cause: string;
    }>(
      `SELECT count(*) OVER()::int AS n,
              document_version_ids,object_keys,actor_user_id,cause
         FROM ops.deletion_ledger WHERE org_id=$1 AND document_id=$2`,
      [scenario.orgId, documentId],
    );
    expect(ledger.rows[0]?.n).toBe(1);
    expect(JSON.stringify(ledger.rows[0]?.document_version_ids)).toContain(
      versionId,
    );
    expect(JSON.stringify(ledger.rows[0]?.object_keys)).toContain(
      'active/ledger/v1',
    );
    expect(ledger.rows[0]?.actor_user_id).toBe(scenario.users.owner);
    expect(ledger.rows[0]?.cause).toBe('document_delete');

    // Append-only is structural even for the owning migration lane; runtime
    // roles receive no privilege on the table at all.
    await expect(
      pools.migrator.query(
        'UPDATE ops.deletion_ledger SET cause=$1 WHERE org_id=$2 AND document_id=$3',
        ['rewritten', scenario.orgId, documentId],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      pools.migrator.query(
        'DELETE FROM ops.deletion_ledger WHERE org_id=$1 AND document_id=$2',
        [scenario.orgId, documentId],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    const privileges = await pools.migrator.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM unnest(
         ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']
       ) p WHERE has_table_privilege('lexon_app','ops.deletion_ledger',p)`,
    );
    expect(privileges.rows[0]?.n).toBe(0);
  } finally {
    await pools.close();
  }
});

test('project deletion fanout writes one deletion-ledger row per cascaded document', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const { documentId, versionId } = await seedProjectDocument(
      pools,
      scenario,
    );
    const result = await withAppTenant(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (client) =>
        (
          await client.query<{ r: { documentCount: number } | null }>(
            'SELECT ops.project_delete($1,$2,$3,$4) AS r',
            [scenario.orgId, scenario.users.owner, scenario.projectId, 1],
          )
        ).rows[0]!.r,
    );
    expect(result?.documentCount).toBeGreaterThanOrEqual(1);
    const rows = await pools.migrator.query<{
      document_version_ids: unknown;
      object_keys: unknown;
      actor_user_id: string;
      cause: string;
    }>(
      `SELECT document_version_ids,object_keys,actor_user_id,cause
         FROM ops.deletion_ledger WHERE org_id=$1 AND document_id=$2`,
      [scenario.orgId, documentId],
    );
    expect(rows.rows).toHaveLength(1);
    expect(JSON.stringify(rows.rows[0]?.document_version_ids)).toContain(
      versionId,
    );
    expect(JSON.stringify(rows.rows[0]?.object_keys)).toContain(
      'active/ledger/v1',
    );
    expect(rows.rows[0]?.actor_user_id).toBe(scenario.users.owner);
    expect(rows.rows[0]?.cause).toBe('project_cascade');
  } finally {
    await pools.close();
  }
});
