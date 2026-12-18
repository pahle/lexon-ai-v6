import { randomUUID, createHash } from 'node:crypto';
import { expect } from 'vitest';
import {
  TabularColumnSchema,
  TabularReviewDetailSchema,
  TabularExportSchema,
  TabularReviewListResponseSchema,
  TabularRowSchema,
  TabularRunEstimateSchema,
  TabularRunSchema,
  type TabularCell,
} from '@lexon/contracts';
import { test } from '../setup/file-services.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { createOrganizationInspector } from '../../src/infrastructure/db/testing/organization-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { openBackendClient } from '../../src/infrastructure/db/testing/provision.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { createTestApi } from '../setup/test-api.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';
import { createAuthEnvironment } from '../setup/auth-environment.js';
import { securityHarness } from '../setup/security-harness.js';
import { IdentitySessionService } from '../../src/modules/identity-access/identity-session.service.js';
import { OrganizationSwitchService } from '../../src/modules/organizations/organization-switch.service.js';
import { ReviewStreamPublisher } from '../../src/modules/tabular-review/tabular-review-streams.js';

// F13 task 4: review/column/row REST surface. Document contents and extraction
// text in this test are synthetic fixtures; object keys never leave the API.

const password = 'Tabular-api-42!';

async function boot(services: Parameters<typeof createAuthEnvironment>[0]) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-tabular-${randomUUID()}.json`,
  );
  const app = await createTestApi(loadRuntimeConfig('api', env));
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();
  const proof = await createAuthFixture(services, { secret: env.AUTH_SECRET });
  const organizations = createOrganizationInspector(services);
  const security = securityHarness(proof);
  const switching = new OrganizationSwitchService(
    new IdentitySessionService(proof.integration),
  );
  const pools = createPlatformPools(services);
  async function activate(actor: { cookieHeaders: Headers }, orgId: string) {
    await security.identity(actor.cookieHeaders, (identity) =>
      switching.select(identity, orgId),
    );
  }
  async function signIn(name: string) {
    return proof.signIn({
      body: { name, email: `${randomUUID()}@example.test`, password },
    });
  }
  function jsonHeaders(actor: { cookieHeaders: Headers }) {
    const headers = new Headers(actor.cookieHeaders);
    headers.set('content-type', 'application/json');
    headers.set('origin', 'http://localhost:3000');
    return headers;
  }
  async function api(
    actor: { cookieHeaders: Headers },
    method: string,
    path: string,
    body?: unknown,
  ) {
    const response = await fetch(`${origin}${path}`, {
      method,
      headers: jsonHeaders(actor),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return {
      status: response.status,
      json: response.status === 204 ? null : await response.json(),
    };
  }
  async function scenario() {
    const owner = await signIn('Review owner');
    const editor = await signIn('Review editor');
    const viewer = await signIn('Review viewer');
    const outsider = await signIn('Review outsider');
    const team = await organizations.seedTeam([
      owner.userId,
      editor.userId,
      viewer.userId,
      outsider.userId,
    ]);
    for (const user of [owner, editor, viewer, outsider])
      await activate(user, team.id);
    const created = await api(owner, 'POST', '/api/projects', {
      name: 'Tabular API matter',
    });
    if (created.status !== 201)
      throw new Error(`Project fixture failed: HTTP ${created.status}`);
    const projectId = created.json.id as string;
    for (const [user, role] of [
      [editor, 'editor'],
      [viewer, 'viewer'],
    ] as const) {
      const added = await api(
        owner,
        'POST',
        `/api/projects/${projectId}/members`,
        {
          userId: user.userId,
          role,
        },
      );
      if (added.status !== 201)
        throw new Error(`Member fixture failed: HTTP ${added.status}`);
    }
    return { owner, editor, viewer, outsider, team, projectId };
  }
  async function seedDocumentVersion(input: {
    orgId: string;
    projectId?: string | null;
    uploader: { userId: string };
    status?: string;
    withChunk?: boolean;
    displayName?: string;
    documentText?: string;
    documentChunks?: readonly string[];
    sizeBytes?: number;
  }) {
    const documentId = randomUUID();
    const versionId = randomUUID();
    const digest = createHash('sha256')
      .update(`synthetic-${versionId}`)
      .digest('hex');
    await pools.migrator.query(
      `INSERT INTO app.documents
         (org_id,id,project_id,uploaded_by_user_id,display_name)
       VALUES ($5,$2,$3,$1,$4)`,
      [
        input.uploader.userId,
        documentId,
        input.projectId ?? null,
        input.displayName ?? `Synthetic ${versionId.slice(0, 8)}.pdf`,
        input.orgId,
      ],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_versions
         (org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,object_key,status,page_count,created_by_user_id,activated_at,processed_at)
       VALUES ($8,$2,$3,1,$4,'application/pdf',$9,decode($5,'hex'),$6,$7,1,$1,clock_timestamp(),clock_timestamp())`,
      [
        input.uploader.userId,
        versionId,
        documentId,
        input.displayName ?? `Synthetic ${versionId.slice(0, 8)}.pdf`,
        digest,
        `synthetic/object/${versionId}`,
        input.status ?? 'ready',
        input.orgId,
        input.sizeBytes ?? 128,
      ],
    );
    await pools.migrator.query(
      'UPDATE app.documents SET current_version_id=$2,version_count=1 WHERE id=$1',
      [documentId, versionId],
    );
    if (input.withChunk !== false) {
      const chunks = input.documentChunks ?? [
        input.documentText ?? 'synthetic indexed text',
      ];
      for (const [index, text] of chunks.entries())
        await pools.migrator.query(
          `INSERT INTO app.document_chunks
             (org_id,document_version_id,chunk_index,text,search_vector,anchor)
           VALUES ($2,$1,$4,$3,to_tsvector('english',$3),'{}'::jsonb)`,
          [versionId, input.orgId, text, index],
        );
    }
    return { documentId, versionId };
  }
  return { app, api, signIn, scenario, seedDocumentVersion, pools, origin };
}

type World = Awaited<ReturnType<typeof boot>>;
type Scenario = Awaited<ReturnType<World['scenario']>>;

async function startSingleCellRun(
  world: World,
  input: {
    owner: Scenario['owner'];
    team: Scenario['team'];
    projectId: string;
    name: string;
    documentText?: string;
    documentChunks?: readonly string[];
    sizeBytes?: number;
  },
) {
  const review = await world.api(input.owner, 'POST', '/api/tabular-reviews', {
    name: input.name,
    matterId: input.projectId,
  });
  if (review.status !== 201)
    throw new Error(`Review fixture failed: HTTP ${review.status}`);
  const reviewId = review.json.id as string;
  const version = await world.seedDocumentVersion({
    orgId: input.team.id,
    projectId: input.projectId,
    uploader: input.owner,
    displayName: `${input.name}.pdf`,
    ...(input.documentText === undefined
      ? {}
      : { documentText: input.documentText }),
    ...(input.documentChunks === undefined
      ? {}
      : { documentChunks: input.documentChunks }),
    ...(input.sizeBytes === undefined ? {} : { sizeBytes: input.sizeBytes }),
  });
  const row = await world.api(
    input.owner,
    'POST',
    `/api/tabular-reviews/${reviewId}/rows`,
    { documentVersionId: version.versionId, position: 0 },
  );
  if (row.status !== 201)
    throw new Error(`Row fixture failed: HTTP ${row.status}`);
  const column = await world.api(
    input.owner,
    'POST',
    `/api/tabular-reviews/${reviewId}/columns`,
    {
      label: 'Termination',
      question: 'How can the agreement be terminated?',
      outputType: 'text',
      position: 0,
    },
  );
  if (column.status !== 201)
    throw new Error(`Column fixture failed: HTTP ${column.status}`);
  const estimateResponse = await world.api(
    input.owner,
    'POST',
    `/api/tabular-reviews/${reviewId}/runs/estimate`,
    { overwriteManualEdits: false },
  );
  const estimate = TabularRunEstimateSchema.parse(estimateResponse.json);
  const started = await world.api(
    input.owner,
    'POST',
    `/api/tabular-reviews/${reviewId}/runs`,
    {
      estimateVersion: estimate.version,
      overwriteManualEdits: false,
    },
  );
  if (started.status !== 201)
    throw new Error(`Run fixture failed: HTTP ${started.status}`);
  return {
    reviewId,
    rowId: row.json.id as string,
    columnId: column.json.id as string,
    documentVersionId: version.versionId,
    run: TabularRunSchema.parse(started.json),
  };
}

test('review CRUD, list filters, pagination, optimistic rename, and uniform denial', async ({
  services,
}) => {
  const world = await boot(services);
  try {
    const { owner, editor, viewer, outsider, projectId } =
      await world.scenario();
    const matter = await world.api(owner, 'POST', '/api/tabular-reviews', {
      name: 'Matter diligence matrix',
      matterId: projectId,
    });
    expect(matter.status).toBe(201);
    const detail = TabularReviewDetailSchema.parse(matter.json);
    expect(detail).toMatchObject({
      scope: 'matter',
      role: 'owner',
      version: 1,
      canEdit: true,
      canRun: true,
    });

    const standalone = await world.api(owner, 'POST', '/api/tabular-reviews', {
      name: 'Standalone comparator',
      matterId: null,
    });
    expect(standalone.status).toBe(201);
    const secondMatter = await world.api(
      owner,
      'POST',
      '/api/tabular-reviews',
      {
        name: 'Second matter matrix',
        matterId: projectId,
      },
    );
    expect(secondMatter.status).toBe(201);

    const editorList = await world.api(
      editor,
      'GET',
      '/api/tabular-reviews?scope=matter&q=diligence',
    );
    expect(editorList.status).toBe(200);
    const list = TabularReviewListResponseSchema.parse(editorList.json);
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ id: detail.id, role: 'editor' });

    const page1 = await world.api(owner, 'GET', '/api/tabular-reviews?limit=1');
    expect(page1.status).toBe(200);
    const firstPage = TabularReviewListResponseSchema.parse(page1.json);
    expect(firstPage.items).toHaveLength(1);
    expect(firstPage.nextCursor).toBeTruthy();
    const page2 = await world.api(
      owner,
      'GET',
      `/api/tabular-reviews?limit=1&cursor=${encodeURIComponent(firstPage.nextCursor!)}`,
    );
    const secondPage = TabularReviewListResponseSchema.parse(page2.json);
    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.items[0]!.id).not.toBe(firstPage.items[0]!.id);

    const viewerRead = await world.api(
      viewer,
      'GET',
      `/api/tabular-reviews/${detail.id}`,
    );
    expect(viewerRead.status).toBe(200);
    expect(TabularReviewDetailSchema.parse(viewerRead.json)).toMatchObject({
      role: 'viewer',
      canEdit: false,
      canRun: false,
    });
    const viewerRename = await world.api(
      viewer,
      'PATCH',
      `/api/tabular-reviews/${detail.id}`,
      { name: 'Viewer overwrite', expectedVersion: 1 },
    );
    expect(viewerRename.status).toBe(403);

    const renamed = await world.api(
      owner,
      'PATCH',
      `/api/tabular-reviews/${detail.id}`,
      {
        name: 'Matter diligence matrix v2',
        expectedVersion: 1,
      },
    );
    expect(renamed.status).toBe(200);
    expect(renamed.json.name).toBe('Matter diligence matrix v2');
    expect(renamed.json.version).toBe(2);
    const staleRename = await world.api(
      owner,
      'PATCH',
      `/api/tabular-reviews/${detail.id}`,
      {
        name: 'Lost update',
        expectedVersion: 1,
      },
    );
    expect(staleRename.status).toBe(409);

    const missing = await world.api(
      outsider,
      'GET',
      `/api/tabular-reviews/${randomUUID()}`,
    );
    const denied = await world.api(
      outsider,
      'GET',
      `/api/tabular-reviews/${detail.id}`,
    );
    expect(missing.status).toBe(404);
    expect(denied.status).toBe(404);
    const strip = (body: Record<string, unknown>) => {
      const copy = { ...(body ?? {}) };
      delete copy.requestId;
      return copy;
    };
    expect(strip(denied.json)).toEqual(strip(missing.json));

    const deleted = await world.api(
      owner,
      'DELETE',
      `/api/tabular-reviews/${detail.id}`,
    );
    expect(deleted.status).toBe(204);
    expect(
      (await world.api(owner, 'GET', `/api/tabular-reviews/${detail.id}`))
        .status,
    ).toBe(404);
  } finally {
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('column lifecycle validates typed options, reorders atomically, and invalidates only non-manual cells in that column', async ({
  services,
}) => {
  const world = await boot(services);
  try {
    const { owner, team, projectId } = await world.scenario();
    const review = await world.api(owner, 'POST', '/api/tabular-reviews', {
      name: 'Column matrix',
      matterId: projectId,
    });
    const reviewId = review.json.id as string;
    const reviewOrgId = team.id;
    const version = await world.seedDocumentVersion({
      orgId: reviewOrgId,
      projectId,
      uploader: owner,
      displayName: 'Indexed contract.pdf',
    });
    const row = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/rows`,
      {
        documentVersionId: version.versionId,
        position: 0,
      },
    );
    expect(row.status).toBe(201);
    const rowId = row.json.id as string;

    const first = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/columns`,
      {
        label: 'Notice period',
        question: 'What notice period applies?',
        outputType: 'number',
        position: 0,
      },
    );
    expect(first.status).toBe(201);
    const firstColumn = TabularColumnSchema.parse(first.json);
    const invalid = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/columns`,
      {
        label: 'Bad choices',
        question: 'Pick options',
        outputType: 'multi_select',
        options: [],
        position: 1,
      },
    );
    expect(invalid.status).toBe(400);
    const second = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/columns`,
      {
        label: 'Data protection',
        question: 'Which data-protection clauses appear?',
        outputType: 'multi_select',
        options: ['PDP', 'security'],
        position: 1,
      },
    );
    expect(second.status).toBe(201);
    const secondColumn = TabularColumnSchema.parse(second.json);

    await world.pools.migrator.query(
      `UPDATE app.tabular_cells SET status='done',manually_edited=false WHERE row_id=$1 AND column_id=$2`,
      [rowId, firstColumn.id],
    );
    await world.pools.migrator.query(
      `UPDATE app.tabular_cells SET status='done',manually_edited=true,manual_updated_by_user_id=$3,manual_updated_at=clock_timestamp() WHERE row_id=$1 AND column_id=$2`,
      [rowId, secondColumn.id, owner.userId],
    );
    const updated = await world.api(
      owner,
      'PATCH',
      `/api/tabular-reviews/${reviewId}/columns/${firstColumn.id}`,
      { question: 'What notice or cure period applies?', expectedVersion: 1 },
    );
    expect(updated.status).toBe(200);
    expect(updated.json.version).toBe(2);
    const states = await world.pools.migrator.query<{
      column_id: string;
      status: string;
      manually_edited: boolean;
    }>(
      'SELECT column_id,status,manually_edited FROM app.tabular_cells WHERE row_id=$1 ORDER BY column_id',
      [rowId],
    );
    expect(states.rows).toHaveLength(2);
    expect(states.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          column_id: firstColumn.id,
          status: 'stale',
          manually_edited: false,
        }),
        expect.objectContaining({
          column_id: secondColumn.id,
          status: 'done',
          manually_edited: true,
        }),
      ]),
    );

    const reordered = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/columns/reorder`,
      {
        columnIds: [secondColumn.id, firstColumn.id],
      },
    );
    expect(reordered.status).toBe(200);
    expect(reordered.json.map((column: { id: string }) => column.id)).toEqual([
      secondColumn.id,
      firstColumn.id,
    ]);
    const removed = await world.api(
      owner,
      'DELETE',
      `/api/tabular-reviews/${reviewId}/columns/${secondColumn.id}`,
    );
    expect(removed.status).toBe(204);
    const remaining = await world.pools.migrator.query<{ count: string }>(
      'SELECT count(*) FROM app.tabular_cells WHERE column_id=$1',
      [secondColumn.id],
    );
    expect(Number(remaining.rows[0]!.count)).toBe(0);
  } finally {
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('row lifecycle requires exact accessible indexed versions, reorders rows, and removes only that row cells', async ({
  services,
}) => {
  const world = await boot(services);
  try {
    const { owner, editor, team, projectId } = await world.scenario();
    const review = await world.api(owner, 'POST', '/api/tabular-reviews', {
      name: 'Row matrix',
      matterId: projectId,
    });
    const reviewId = review.json.id as string;
    const reviewOrgId = team.id;
    const column = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/columns`,
      {
        label: 'Row cascade probe',
        question: 'Synthetic question?',
        outputType: 'text',
        position: 0,
      },
    );
    expect(column.status).toBe(201);
    const readyA = await world.seedDocumentVersion({
      orgId: reviewOrgId,
      projectId,
      uploader: owner,
      displayName: 'Ready A.pdf',
    });
    const readyB = await world.seedDocumentVersion({
      orgId: reviewOrgId,
      projectId,
      uploader: owner,
      displayName: 'Ready B.pdf',
    });
    const unindexed = await world.seedDocumentVersion({
      orgId: reviewOrgId,
      projectId,
      uploader: owner,
      status: 'extracting',
      withChunk: false,
      displayName: 'Unindexed.pdf',
    });
    const rejected = await world.api(
      editor,
      'POST',
      `/api/tabular-reviews/${reviewId}/rows`,
      {
        documentVersionId: unindexed.versionId,
        position: 0,
      },
    );
    expect(rejected.status).toBe(404);

    const first = await world.api(
      editor,
      'POST',
      `/api/tabular-reviews/${reviewId}/rows`,
      {
        documentVersionId: readyA.versionId,
        position: 0,
      },
    );
    expect(first.status).toBe(201);
    const firstRow = TabularRowSchema.parse(first.json);
    expect(firstRow.documentLabel).toBe('Ready A.pdf');
    const second = await world.api(
      editor,
      'POST',
      `/api/tabular-reviews/${reviewId}/rows`,
      {
        documentVersionId: readyB.versionId,
        position: 1,
      },
    );
    expect(second.status).toBe(201);
    const secondRow = TabularRowSchema.parse(second.json);
    const duplicate = await world.api(
      editor,
      'POST',
      `/api/tabular-reviews/${reviewId}/rows`,
      {
        documentVersionId: readyA.versionId,
        position: 2,
      },
    );
    expect(duplicate.status).toBe(409);

    const reordered = await world.api(
      editor,
      'POST',
      `/api/tabular-reviews/${reviewId}/rows/reorder`,
      {
        rowIds: [secondRow.id, firstRow.id],
      },
    );
    expect(reordered.status).toBe(200);
    expect(reordered.json.map((row: { id: string }) => row.id)).toEqual([
      secondRow.id,
      firstRow.id,
    ]);
    const removed = await world.api(
      editor,
      'DELETE',
      `/api/tabular-reviews/${reviewId}/rows/${firstRow.id}`,
    );
    expect(removed.status).toBe(204);
    const counts = await world.pools.migrator.query<{
      row_id: string;
      count: string;
    }>(
      'SELECT row_id,count(*) FROM app.tabular_cells WHERE review_id=$1 GROUP BY row_id',
      [reviewId],
    );
    expect(counts.rows).toEqual([{ row_id: secondRow.id, count: '1' }]);
  } finally {
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('run estimate, quota admission, and transactional ai-batch enqueue use ids only', async ({
  services,
}) => {
  const world = await boot(services);
  try {
    const { owner, viewer, team, projectId } = await world.scenario();
    const review = await world.api(owner, 'POST', '/api/tabular-reviews', {
      name: 'Run admission matrix',
      matterId: projectId,
    });
    const reviewId = review.json.id as string;
    const version = await world.seedDocumentVersion({
      orgId: team.id,
      projectId,
      uploader: owner,
      displayName: 'Run source.pdf',
    });
    const row = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/rows`,
      {
        documentVersionId: version.versionId,
        position: 0,
      },
    );
    expect(row.status).toBe(201);
    const column = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/columns`,
      {
        label: 'Termination',
        question: 'How can the agreement be terminated?',
        outputType: 'text',
        position: 0,
      },
    );
    expect(column.status).toBe(201);

    const denied = await world.api(
      viewer,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs`,
      { estimateVersion: 1, overwriteManualEdits: false },
    );
    expect(denied.status).toBe(403);

    const estimateResponse = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs/estimate`,
      { overwriteManualEdits: false },
    );
    expect(estimateResponse.status).toBe(200);
    const estimate = TabularRunEstimateSchema.parse(estimateResponse.json);
    expect(estimate).toMatchObject({
      rowCount: 1,
      columnCount: 1,
      targetCellCount: 1,
      estimatedModelCalls: 1,
    });

    const staleStart = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs`,
      {
        estimateVersion: estimate.version + 1,
        overwriteManualEdits: false,
      },
    );
    expect(staleStart.status).toBe(409);
    expect(
      await world.pools.migrator.query(
        'SELECT count(*) FROM ops.outbox WHERE type=$1',
        ['tabular.extract.v1'],
      ),
    ).toMatchObject({ rows: [{ count: '0' }] });

    const started = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs`,
      {
        estimateVersion: estimate.version,
        overwriteManualEdits: false,
      },
    );
    expect(started.status).toBe(201);
    const run = TabularRunSchema.parse(started.json);
    expect(run).toMatchObject({
      reviewId,
      status: 'queued',
      generation: 1,
      targetCellCount: 1,
      completedCellCount: 0,
      errorCellCount: 0,
    });
    const stored = await world.pools.migrator.query<{
      estimated_model_calls: number;
      target_cell_count: number;
      estimated_input_tokens_min: number;
      estimated_input_tokens_max: number;
      estimated_output_tokens: number;
      estimated_cost_usd_min: string;
      estimated_cost_usd_max: string;
    }>(
      `SELECT estimated_model_calls,target_cell_count,estimated_input_tokens_min,
        estimated_input_tokens_max,estimated_output_tokens,
        estimated_cost_usd_min,estimated_cost_usd_max
       FROM app.tabular_runs WHERE id=$1`,
      [run.id],
    );
    expect(stored.rows[0]).toMatchObject({
      estimated_model_calls: estimate.estimatedModelCalls,
      target_cell_count: estimate.targetCellCount,
      estimated_input_tokens_min: estimate.estimatedInputTokensMin,
      estimated_input_tokens_max: estimate.estimatedInputTokensMax,
      estimated_output_tokens: estimate.estimatedOutputTokens,
      estimated_cost_usd_min: String(estimate.estimatedCostUsdMin),
      estimated_cost_usd_max: String(estimate.estimatedCostUsdMax),
    });
    const outbox = await world.pools.migrator.query<{
      type: string;
      payload: Record<string, unknown>;
      queue_name: string;
      priority: number;
    }>(
      `SELECT type,payload,queue_name,priority FROM ops.outbox
       WHERE type='tabular.extract.v1' ORDER BY created_at,id`,
    );
    expect(outbox.rows).toHaveLength(1);
    expect(outbox.rows[0]).toMatchObject({
      queue_name: 'ai-batch',
      priority: 8,
    });
    expect(outbox.rows[0]!.payload).toEqual({
      reviewId,
      runId: run.id,
      rowId: row.json.id,
      generation: 1,
    });
    expect(JSON.stringify(outbox.rows[0]!.payload)).not.toMatch(
      /question|documentText|Termination/,
    );

    const cancelled = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs/${run.id}/cancel`,
      {},
    );
    expect(cancelled.status).toBe(200);
    const blockedEstimateResponse = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs/estimate`,
      { overwriteManualEdits: false },
    );
    expect(blockedEstimateResponse.status).toBe(200);
    await world.pools.migrator.query(
      `INSERT INTO app.organization_usage_quotas
         (org_id,monthly_credit_limit,updated_by_user_id)
       VALUES ($1,0,$2) ON CONFLICT (org_id) DO UPDATE SET monthly_credit_limit=0`,
      [team.id, owner.userId],
    );
    const blocked = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs`,
      {
        estimateVersion: blockedEstimateResponse.json.version,
        overwriteManualEdits: false,
      },
    );
    expect(blocked.status).toBe(429);
    expect(blocked.json.error.code).toBe('org_quota_exceeded');
    const afterBlocked = await world.pools.migrator.query<{ count: string }>(
      `SELECT count(*) FROM ops.outbox WHERE type='tabular.extract.v1'`,
    );
    expect(Number(afterBlocked.rows[0]!.count)).toBe(1);
  } finally {
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('run cancellation settles target cells and permits a retry generation', async ({
  services,
}) => {
  const world = await boot(services);
  try {
    const { owner, team, projectId } = await world.scenario();
    const review = await world.api(owner, 'POST', '/api/tabular-reviews', {
      name: 'Cancellation matrix',
      matterId: projectId,
    });
    const reviewId = review.json.id as string;
    const version = await world.seedDocumentVersion({
      orgId: team.id,
      projectId,
      uploader: owner,
      displayName: 'Cancellation source.pdf',
    });
    const row = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/rows`,
      { documentVersionId: version.versionId, position: 0 },
    );
    expect(row.status).toBe(201);
    const column = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/columns`,
      {
        label: 'Parties',
        question: 'Who are the parties?',
        outputType: 'text',
        position: 0,
      },
    );
    expect(column.status).toBe(201);
    const estimateResponse = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs/estimate`,
      { overwriteManualEdits: false },
    );
    const firstEstimate = TabularRunEstimateSchema.parse(estimateResponse.json);
    const started = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs`,
      {
        estimateVersion: firstEstimate.version,
        overwriteManualEdits: false,
      },
    );
    expect(started.status).toBe(201);
    const firstRun = TabularRunSchema.parse(started.json);

    const cancelled = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs/${firstRun.id}/cancel`,
      {},
    );
    expect(cancelled.status).toBe(200);
    const cancelledRun = TabularRunSchema.parse(cancelled.json);
    expect(cancelledRun).toMatchObject({
      id: firstRun.id,
      status: 'cancelled',
      targetCellCount: 1,
      completedCellCount: 0,
      errorCellCount: 0,
      cancelledCellCount: 1,
    });
    expect(cancelledRun.completedAt).not.toBeNull();
    const detailAfterCancel = await world.api(
      owner,
      'GET',
      `/api/tabular-reviews/${reviewId}`,
    );
    expect(detailAfterCancel.status).toBe(200);
    expect(detailAfterCancel.json.cells).toEqual([
      expect.objectContaining({ status: 'cancelled' }),
    ]);

    const retryEstimateResponse = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs/estimate`,
      { overwriteManualEdits: false },
    );
    const retryEstimate = TabularRunEstimateSchema.parse(
      retryEstimateResponse.json,
    );
    expect(retryEstimate.targetCellCount).toBe(1);
    const retry = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs`,
      {
        estimateVersion: retryEstimate.version,
        overwriteManualEdits: false,
      },
    );
    expect(retry.status).toBe(201);
    expect(retry.json).toMatchObject({ generation: 2, status: 'queued' });
  } finally {
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('a cancelled queued extraction job is idempotently done without cell writes', async ({
  services,
}) => {
  const world = await boot(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const { owner, team, projectId } = await world.scenario();
    const review = await world.api(owner, 'POST', '/api/tabular-reviews', {
      name: 'Cancelled worker matrix',
      matterId: projectId,
    });
    const reviewId = review.json.id as string;
    const version = await world.seedDocumentVersion({
      orgId: team.id,
      projectId,
      uploader: owner,
      displayName: 'Cancelled worker source.pdf',
    });
    const row = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/rows`,
      { documentVersionId: version.versionId, position: 0 },
    );
    const column = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/columns`,
      {
        label: 'Termination',
        question: 'How can the agreement be terminated?',
        outputType: 'text',
        position: 0,
      },
    );
    expect(row.status).toBe(201);
    expect(column.status).toBe(201);
    const estimateResponse = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs/estimate`,
      { overwriteManualEdits: false },
    );
    const estimate = TabularRunEstimateSchema.parse(estimateResponse.json);
    const started = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs`,
      {
        estimateVersion: estimate.version,
        overwriteManualEdits: false,
      },
    );
    const run = TabularRunSchema.parse(started.json);
    const cancelled = await world.api(
      owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs/${run.id}/cancel`,
      {},
    );
    expect(cancelled.status).toBe(200);
    const { TabularExtractionWorker } =
      await import('../../src/modules/tabular-review/tabular-extraction-worker.js');
    const worker = new TabularExtractionWorker(database);
    const controller = new AbortController();
    const permit = {
      orgId: team.id,
      slot: 0,
      leaseMs: 1000,
      ownerReference: {
        orgId: team.id,
        slot: 0,
        ownerToken: randomUUID(),
      },
      renew: async () => 'renewed' as const,
      release: async () => true,
      releaseChecked: async () => 'released' as const,
    };
    const job = {
      outboxId: randomUUID(),
      type: 'tabular.extract.v1' as const,
      ctx: { orgId: team.id, userId: owner.userId },
      payload: {
        reviewId,
        runId: run.id,
        rowId: row.json.id as string,
        generation: run.generation,
      },
    };
    const context = { signal: controller.signal, permit };
    await expect(worker.execute(job, context)).resolves.toEqual({
      kind: 'done',
    });
    await expect(worker.execute(job, context)).resolves.toEqual({
      kind: 'done',
    });
    const detail = await world.api(
      owner,
      'GET',
      `/api/tabular-reviews/${reviewId}`,
    );
    expect(detail.json.cells).toEqual([
      expect.objectContaining({ status: 'cancelled', manuallyEdited: false }),
    ]);
  } finally {
    await database.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('an active extraction model call is cooperatively aborted by cancellation', async ({
  services,
}) => {
  const world = await boot(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await world.scenario();
    const fixture = await startSingleCellRun(world, {
      owner: scenario.owner,
      team: scenario.team,
      projectId: scenario.projectId,
      name: 'Active cancellation matrix',
    });
    const { TabularExtractionWorker } =
      await import('../../src/modules/tabular-review/tabular-extraction-worker.js');
    let markStarted!: () => void;
    const extractionStarted = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    let abortObserved = false;
    const worker = new TabularExtractionWorker(database, {
      extractRow: ({ signal }) =>
        new Promise<never>((_resolve, reject) => {
          markStarted();
          if (signal.aborted) {
            abortObserved = true;
            reject(signal.reason);
            return;
          }
          signal.addEventListener(
            'abort',
            () => {
              abortObserved = true;
              reject(signal.reason);
            },
            { once: true },
          );
        }),
    });
    const permit = {
      orgId: scenario.team.id,
      slot: 0,
      leaseMs: 1000,
      ownerReference: {
        orgId: scenario.team.id,
        slot: 0,
        ownerToken: randomUUID(),
      },
      renew: async () => 'renewed' as const,
      release: async () => true,
      releaseChecked: async () => 'released' as const,
    };
    const controller = new AbortController();
    const tracked = worker
      .execute(
        {
          outboxId: randomUUID(),
          type: 'tabular.extract.v1',
          ctx: { orgId: scenario.team.id, userId: scenario.owner.userId },
          payload: {
            reviewId: fixture.reviewId,
            runId: fixture.run.id,
            rowId: fixture.rowId,
            generation: fixture.run.generation,
          },
        },
        { signal: controller.signal, permit },
      )
      .then(
        (value) => ({ kind: 'settled' as const, value }),
        (error) => ({ kind: 'failed' as const, error }),
      );
    const first = await Promise.race([
      extractionStarted.then(() => 'started' as const),
      tracked,
    ]);
    expect(first).toBe('started');
    const cancelled = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${fixture.reviewId}/runs/${fixture.run.id}/cancel`,
      {},
    );
    expect(cancelled.status).toBe(200);
    await expect
      .poll(() => abortObserved, { interval: 25, timeout: 3000 })
      .toBe(true);
    await expect(tracked).resolves.toEqual({
      kind: 'settled',
      value: { kind: 'done' },
    });
    const detail = await world.api(
      scenario.owner,
      'GET',
      `/api/tabular-reviews/${fixture.reviewId}`,
    );
    expect(detail.json.cells).toEqual([
      expect.objectContaining({ status: 'cancelled' }),
    ]);
  } finally {
    await database.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('a second run or scoped retry is rejected while a run is active', async ({
  services,
}) => {
  const world = await boot(services);
  try {
    const scenario = await world.scenario();
    const fixture = await startSingleCellRun(world, {
      owner: scenario.owner,
      team: scenario.team,
      projectId: scenario.projectId,
      name: 'Active run exclusivity matrix',
    });
    const activeDetail = await world.api(
      scenario.owner,
      'GET',
      `/api/tabular-reviews/${fixture.reviewId}`,
    );
    expect(activeDetail.status).toBe(200);
    expect(activeDetail.json.status).toBe('running');
    const estimateResponse = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${fixture.reviewId}/runs/estimate`,
      { overwriteManualEdits: false },
    );
    expect(estimateResponse.status).toBe(200);
    const estimate = TabularRunEstimateSchema.parse(estimateResponse.json);
    const overlapping = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${fixture.reviewId}/runs`,
      {
        estimateVersion: estimate.version,
        overwriteManualEdits: false,
      },
    );
    expect(overlapping.status).toBe(409);
    expect(overlapping.json.error.code).toBe('CONFLICT');
    const retry = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${fixture.reviewId}/cells/retry`,
      {},
    );
    expect(retry.status).toBe(409);
    expect(retry.json.error.code).toBe('CONFLICT');
    const runs = await world.pools.migrator.query<{
      count: string;
      run_id: string | null;
    }>(
      `SELECT
         (SELECT count(*) FROM app.tabular_runs WHERE org_id=$1 AND review_id=$2) AS count,
         (SELECT run_id::text FROM app.tabular_cells WHERE org_id=$1 AND review_id=$2 AND row_id=$3 AND column_id=$4) AS run_id`,
      [scenario.team.id, fixture.reviewId, fixture.rowId, fixture.columnId],
    );
    expect(runs.rows[0]).toEqual({ count: '1', run_id: fixture.run.id });
  } finally {
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('column updates and row or column deletion are rejected while a run is active', async ({
  services,
}) => {
  const world = await boot(services);
  try {
    const scenario = await world.scenario();
    const fixture = await startSingleCellRun(world, {
      owner: scenario.owner,
      team: scenario.team,
      projectId: scenario.projectId,
      name: 'Active structural mutation matrix',
    });
    const updatedColumn = await world.api(
      scenario.owner,
      'PATCH',
      `/api/tabular-reviews/${fixture.reviewId}/columns/${fixture.columnId}`,
      {
        question: 'What termination notice period applies?',
        expectedVersion: 1,
      },
    );
    expect(updatedColumn.status).toBe(409);
    expect(updatedColumn.json.error.code).toBe('CONFLICT');
    const removedRow = await world.api(
      scenario.owner,
      'DELETE',
      `/api/tabular-reviews/${fixture.reviewId}/rows/${fixture.rowId}`,
    );
    expect(removedRow.status).toBe(409);
    expect(removedRow.json.error.code).toBe('CONFLICT');
    const removedColumn = await world.api(
      scenario.owner,
      'DELETE',
      `/api/tabular-reviews/${fixture.reviewId}/columns/${fixture.columnId}`,
    );
    expect(removedColumn.status).toBe(409);
    expect(removedColumn.json.error.code).toBe('CONFLICT');
    const detail = await world.api(
      scenario.owner,
      'GET',
      `/api/tabular-reviews/${fixture.reviewId}`,
    );
    expect(detail.status).toBe(200);
    expect(detail.json.rows).toHaveLength(1);
    expect(detail.json.columns).toHaveLength(1);
    expect(detail.json.cells).toHaveLength(1);

    const cancelled = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${fixture.reviewId}/runs/${fixture.run.id}/cancel`,
      {},
    );
    expect(cancelled.status).toBe(200);
    const updateColumnAfterCancel = await world.api(
      scenario.owner,
      'PATCH',
      `/api/tabular-reviews/${fixture.reviewId}/columns/${fixture.columnId}`,
      {
        question: 'What termination notice period applies?',
        expectedVersion: 1,
      },
    );
    expect(updateColumnAfterCancel.status).toBe(200);
    const deleteRowAfterCancel = await world.api(
      scenario.owner,
      'DELETE',
      `/api/tabular-reviews/${fixture.reviewId}/rows/${fixture.rowId}`,
    );
    expect(deleteRowAfterCancel.status).toBe(204);
    const deleteColumnAfterCancel = await world.api(
      scenario.owner,
      'DELETE',
      `/api/tabular-reviews/${fixture.reviewId}/columns/${fixture.columnId}`,
    );
    expect(deleteColumnAfterCancel.status).toBe(204);
  } finally {
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('structured extraction writes typed cells, citations, usage, and run completion', async ({
  services,
}) => {
  const world = await boot(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await world.scenario();
    const review = await world.api(
      scenario.owner,
      'POST',
      '/api/tabular-reviews',
      {
        name: 'Structured extraction matrix',
        matterId: scenario.projectId,
      },
    );
    const reviewId = review.json.id as string;
    const version = await world.seedDocumentVersion({
      orgId: scenario.team.id,
      projectId: scenario.projectId,
      uploader: scenario.owner,
      displayName: 'Structured extraction source.pdf',
      documentText:
        'The agreement may be terminated with thirty days written notice.',
    });
    const row = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/rows`,
      { documentVersionId: version.versionId, position: 0 },
    );
    const column = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/columns`,
      {
        label: 'Termination',
        question: 'How can the agreement be terminated?',
        outputType: 'text',
        position: 0,
      },
    );
    expect(row.status).toBe(201);
    expect(column.status).toBe(201);
    const estimateResponse = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs/estimate`,
      { overwriteManualEdits: false },
    );
    const estimate = TabularRunEstimateSchema.parse(estimateResponse.json);
    const started = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs`,
      {
        estimateVersion: estimate.version,
        overwriteManualEdits: false,
      },
    );
    const run = TabularRunSchema.parse(started.json);
    const columnId = column.json.id as string;
    const calls: unknown[] = [];
    const caller = {
      call: async (input: unknown) => {
        calls.push(input);
        return {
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
          usage: { inputTokens: 101, outputTokens: 23, cachedInputTokens: 17 },
          costUsd: '0.000123',
          generationId: 'gen-tabular-ledger',
          provider: 'openrouter',
        };
      },
    };
    const { TabularStructuredRowExtractor } =
      await import('../../src/modules/tabular-review/tabular-structured-row-extractor.js');
    const { TabularExtractionWorker } =
      await import('../../src/modules/tabular-review/tabular-extraction-worker.js');
    const worker = new TabularExtractionWorker(
      database,
      new TabularStructuredRowExtractor(database, caller),
    );
    const permit = {
      orgId: scenario.team.id,
      slot: 0,
      leaseMs: 1000,
      ownerReference: {
        orgId: scenario.team.id,
        slot: 0,
        ownerToken: randomUUID(),
      },
      renew: async () => 'renewed' as const,
      release: async () => true,
      releaseChecked: async () => 'released' as const,
    };
    const controller = new AbortController();
    await expect(
      worker.execute(
        {
          outboxId: randomUUID(),
          type: 'tabular.extract.v1',
          ctx: { orgId: scenario.team.id, userId: scenario.owner.userId },
          payload: {
            reviewId,
            runId: run.id,
            rowId: row.json.id as string,
            generation: run.generation,
          },
        },
        { signal: controller.signal, permit },
      ),
    ).resolves.toEqual({ kind: 'done' });

    expect(calls).toHaveLength(1);
    const detail = await world.api(
      scenario.owner,
      'GET',
      `/api/tabular-reviews/${reviewId}`,
    );
    expect(detail.json.cells).toEqual([
      expect.objectContaining({
        columnId,
        status: 'done',
        value: {
          type: 'text',
          text: 'With thirty days written notice',
        },
        citations: [
          expect.objectContaining({
            excerpt: 'thirty days written notice',
            verificationState: 'verified',
          }),
        ],
      }),
    ]);
    const runRow = await world.pools.migrator.query<{
      status: string;
      completed_cell_count: number;
      error_cell_count: number;
      actual_model_calls: number;
      actual_input_tokens: number;
      actual_output_tokens: number;
      actual_cached_input_tokens: number;
      actual_cost_usd: string;
    }>(
      `SELECT status,completed_cell_count,error_cell_count,actual_model_calls,
        actual_input_tokens,actual_output_tokens,actual_cached_input_tokens,actual_cost_usd::text
       FROM app.tabular_runs WHERE org_id=$1 AND review_id=$2 AND id=$3`,
      [scenario.team.id, reviewId, run.id],
    );
    expect(runRow.rows[0]).toEqual({
      status: 'completed',
      completed_cell_count: 1,
      error_cell_count: 0,
      actual_model_calls: 1,
      actual_input_tokens: 101,
      actual_output_tokens: 23,
      actual_cached_input_tokens: 17,
      actual_cost_usd: '0.000123',
    });
    const usageEvents = await world.pools.migrator.query<{
      outcome: string;
      estimated_input_tokens: number;
      reserved_input_tokens: number;
      reported_input_tokens: number | null;
      reported_output_tokens: number | null;
      cached_input_tokens: number | null;
      cost_usd: string | null;
      generation_id: string | null;
      observed_provider: string | null;
      profile_id: string;
      run_id: string;
      step_id: string;
    }>(
      `SELECT outcome,estimated_input_tokens,reserved_input_tokens,reported_input_tokens,
        reported_output_tokens,cached_input_tokens,cost_usd::text,generation_id,observed_provider,profile_id,run_id,step_id
       FROM app.usage_events WHERE org_id=$1 AND run_id=$2`,
      [scenario.team.id, run.id],
    );
    expect(usageEvents.rows).toEqual([
      expect.objectContaining({
        outcome: 'succeeded',
        estimated_input_tokens: expect.any(Number),
        reserved_input_tokens: expect.any(Number),
        reported_input_tokens: 101,
        reported_output_tokens: 23,
        cached_input_tokens: 17,
        cost_usd: '0.000123',
        generation_id: 'gen-tabular-ledger',
        observed_provider: 'openrouter',
        profile_id: 'tabular-extraction',
        run_id: run.id,
        step_id: row.json.id,
      }),
    ]);
    expect(usageEvents.rows[0]!.estimated_input_tokens).toBeGreaterThan(0);
    expect(usageEvents.rows[0]!.reserved_input_tokens).toBe(
      usageEvents.rows[0]!.estimated_input_tokens,
    );
    const cellRow = await world.pools.migrator.query<{
      input_tokens: number;
      output_tokens: number;
      cached_input_tokens: number;
      cost_usd: string;
      model_id: string;
    }>(
      `SELECT input_tokens,output_tokens,cached_input_tokens,cost_usd::text,model_id
       FROM app.tabular_cells WHERE org_id=$1 AND review_id=$2 AND row_id=$3 AND column_id=$4`,
      [scenario.team.id, reviewId, row.json.id, columnId],
    );
    expect(cellRow.rows[0]).toEqual({
      input_tokens: 101,
      output_tokens: 23,
      cached_input_tokens: 17,
      cost_usd: '0.000123',
      model_id: 'openai/gpt-6-luna',
    });
  } finally {
    await database.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('extraction publishes a running cell status before the model call completes', async ({
  services,
}) => {
  const world = await boot(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  const { Redis } = await import('ioredis');
  const redis = new Redis(services.valkey.streamsUrl, {
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  const publisher = new ReviewStreamPublisher(
    services.valkey.streamsUrl,
    services.queuePrefix,
  );
  try {
    const scenario = await world.scenario();
    const fixture = await startSingleCellRun(world, {
      owner: scenario.owner,
      team: scenario.team,
      projectId: scenario.projectId,
      name: 'Running status stream matrix',
      documentText:
        'The agreement may be terminated with thirty days written notice.',
    });
    const streamKey = `${services.queuePrefix}:tabular-review:${fixture.reviewId}:events`;
    const streamEvents = async () => {
      const entries = await redis.xrange(streamKey, '-', '+');
      return entries.flatMap(([, fields]) => {
        const index = fields.indexOf('event');
        const raw = fields[index + 1];
        if (index === -1 || !raw?.startsWith('{')) return [];
        return [JSON.parse(raw) as Record<string, unknown>];
      });
    };
    const caller = {
      call: async () => {
        const deadline = Date.now() + 2_000;
        for (;;) {
          const events = await streamEvents();
          const running = events.find(
            (event) =>
              event.type === 'cell_status' &&
              event.rowId === fixture.rowId &&
              event.columnId === fixture.columnId &&
              event.status === 'running',
          );
          if (running) {
            expect(JSON.stringify(running)).not.toContain(
              'thirty days written notice',
            );
            break;
          }
          if (Date.now() > deadline)
            throw new Error(
              'running cell_status was not published before extraction',
            );
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        return {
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
          usage: { inputTokens: 101, outputTokens: 23, cachedInputTokens: 0 },
        };
      },
    };
    const { TabularStructuredRowExtractor } =
      await import('../../src/modules/tabular-review/tabular-structured-row-extractor.js');
    const { TabularExtractionWorker } =
      await import('../../src/modules/tabular-review/tabular-extraction-worker.js');
    const worker = new TabularExtractionWorker(
      database,
      new TabularStructuredRowExtractor(
        database,
        caller,
        undefined,
        undefined,
        publisher,
      ),
      publisher,
    );
    const permit = {
      orgId: scenario.team.id,
      slot: 0,
      leaseMs: 1000,
      ownerReference: {
        orgId: scenario.team.id,
        slot: 0,
        ownerToken: randomUUID(),
      },
      renew: async () => 'renewed' as const,
      release: async () => true,
      releaseChecked: async () => 'released' as const,
    };
    const controller = new AbortController();
    await expect(
      worker.execute(
        {
          outboxId: randomUUID(),
          type: 'tabular.extract.v1',
          ctx: { orgId: scenario.team.id, userId: scenario.owner.userId },
          payload: {
            reviewId: fixture.reviewId,
            runId: fixture.run.id,
            rowId: fixture.rowId,
            generation: fixture.run.generation,
          },
        },
        { signal: controller.signal, permit },
      ),
    ).resolves.toEqual({ kind: 'done' });

    const deadline = Date.now() + 2_000;
    let events: Record<string, unknown>[] = [];
    while (Date.now() <= deadline) {
      events = await streamEvents();
      if (
        events.some(
          (event) =>
            event.type === 'cell_status' &&
            event.rowId === fixture.rowId &&
            event.columnId === fixture.columnId &&
            event.status === 'done',
        )
      )
        break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const runningIndex = events.findIndex(
      (event) =>
        event.type === 'cell_status' &&
        event.rowId === fixture.rowId &&
        event.columnId === fixture.columnId &&
        event.status === 'running',
    );
    const doneIndex = events.findIndex(
      (event) =>
        event.type === 'cell_status' &&
        event.rowId === fixture.rowId &&
        event.columnId === fixture.columnId &&
        event.status === 'done',
    );
    expect(runningIndex).toBeGreaterThanOrEqual(0);
    expect(doneIndex).toBeGreaterThan(runningIndex);
    const terminal = events.find(
      (event) =>
        event.type === 'run_status' &&
        event.runId === fixture.run.id &&
        event.status === 'completed',
    );
    expect(terminal).toEqual(
      expect.objectContaining({
        reviewId: fixture.reviewId,
        generation: fixture.run.generation,
        completedCellCount: 1,
        errorCellCount: 0,
      }),
    );
  } finally {
    await publisher.close();
    redis.disconnect();
    await database.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('missing structured output cells are isolated from valid cells in the same call', async ({
  services,
}) => {
  const world = await boot(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await world.scenario();
    const review = await world.api(
      scenario.owner,
      'POST',
      '/api/tabular-reviews',
      { name: 'Partial extraction matrix', matterId: scenario.projectId },
    );
    const reviewId = review.json.id as string;
    const version = await world.seedDocumentVersion({
      orgId: scenario.team.id,
      projectId: scenario.projectId,
      uploader: scenario.owner,
      displayName: 'Partial extraction source.pdf',
      documentText: 'The fee is IDR 5000000 and termination requires notice.',
    });
    const row = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/rows`,
      { documentVersionId: version.versionId, position: 0 },
    );
    const firstColumn = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/columns`,
      {
        label: 'Fee',
        question: 'What is the fee?',
        outputType: 'text',
        position: 0,
      },
    );
    const secondColumn = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/columns`,
      {
        label: 'Termination',
        question: 'What termination notice is required?',
        outputType: 'text',
        position: 1,
      },
    );
    expect(firstColumn.status).toBe(201);
    expect(secondColumn.status).toBe(201);
    const estimateResponse = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs/estimate`,
      { overwriteManualEdits: false },
    );
    const estimate = TabularRunEstimateSchema.parse(estimateResponse.json);
    const started = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs`,
      { estimateVersion: estimate.version, overwriteManualEdits: false },
    );
    const run = TabularRunSchema.parse(started.json);
    const caller = {
      call: async () => ({
        output: {
          cell_000: {
            value: 'IDR 5000000',
            citations: [
              {
                chunkIndex: 0,
                page: null,
                paragraph: null,
                excerpt: 'IDR 5000000',
              },
            ],
          },
        },
        usage: { inputTokens: 101, outputTokens: 23, cachedInputTokens: 17 },
        costUsd: '0.000123',
      }),
    };
    const { TabularStructuredRowExtractor } =
      await import('../../src/modules/tabular-review/tabular-structured-row-extractor.js');
    const { TabularExtractionWorker } =
      await import('../../src/modules/tabular-review/tabular-extraction-worker.js');
    const worker = new TabularExtractionWorker(
      database,
      new TabularStructuredRowExtractor(database, caller),
    );
    const permit = {
      orgId: scenario.team.id,
      slot: 0,
      leaseMs: 1000,
      ownerReference: {
        orgId: scenario.team.id,
        slot: 0,
        ownerToken: randomUUID(),
      },
      renew: async () => 'renewed' as const,
      release: async () => true,
      releaseChecked: async () => 'released' as const,
    };
    await expect(
      worker.execute(
        {
          outboxId: randomUUID(),
          type: 'tabular.extract.v1',
          ctx: { orgId: scenario.team.id, userId: scenario.owner.userId },
          payload: {
            reviewId,
            runId: run.id,
            rowId: row.json.id as string,
            generation: run.generation,
          },
        },
        { signal: new AbortController().signal, permit },
      ),
    ).resolves.toEqual({ kind: 'done' });

    const detail = await world.api(
      scenario.owner,
      'GET',
      `/api/tabular-reviews/${reviewId}`,
    );
    const cells = Object.fromEntries(
      detail.json.cells.map((cell: { columnId: string }) => [
        cell.columnId,
        cell,
      ]),
    ) as Record<string, TabularCell>;
    const first = cells[firstColumn.json.id as string];
    const second = cells[secondColumn.json.id as string];
    expect(first).toMatchObject({
      status: 'done',
      value: { type: 'text', text: 'IDR 5000000' },
    });
    expect(second).toMatchObject({
      status: 'error',
      value: null,
      citations: [],
    });
    const runRow = await world.pools.migrator.query<{
      status: string;
      completed_cell_count: number;
      error_cell_count: number;
      actual_input_tokens: number;
      actual_output_tokens: number;
      actual_cached_input_tokens: number;
      actual_cost_usd: string;
    }>(
      `SELECT status,completed_cell_count,error_cell_count,actual_input_tokens,
        actual_output_tokens,actual_cached_input_tokens,actual_cost_usd::text
       FROM app.tabular_runs WHERE org_id=$1 AND review_id=$2 AND id=$3`,
      [scenario.team.id, reviewId, run.id],
    );
    expect(runRow.rows[0]).toEqual({
      status: 'completed_with_errors',
      completed_cell_count: 1,
      error_cell_count: 1,
      actual_input_tokens: 101,
      actual_output_tokens: 23,
      actual_cached_input_tokens: 17,
      actual_cost_usd: '0.000123',
    });
    const tokenRows = await world.pools.migrator.query<{
      column_id: string;
      input_tokens: number | null;
      output_tokens: number | null;
      cached_input_tokens: number | null;
      cost_usd: string | null;
    }>(
      `SELECT column_id,input_tokens,output_tokens,cached_input_tokens,cost_usd::text
       FROM app.tabular_cells WHERE org_id=$1 AND review_id=$2 AND row_id=$3`,
      [scenario.team.id, reviewId, row.json.id],
    );
    expect(
      Object.fromEntries(
        tokenRows.rows.map((cell) => [
          cell.column_id,
          {
            input: cell.input_tokens,
            output: cell.output_tokens,
            cached: cell.cached_input_tokens,
            cost: cell.cost_usd,
          },
        ]),
      ),
    ).toEqual({
      [firstColumn.json.id as string]: {
        input: 51,
        output: 12,
        cached: 9,
        cost: '0.0000615',
      },
      [secondColumn.json.id as string]: {
        input: 50,
        output: 11,
        cached: 8,
        cost: '0.0000615',
      },
    });
  } finally {
    await database.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('oversize documents use F8 retrieval excerpts instead of the full ordered context', async ({
  services,
}) => {
  const world = await boot(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await world.scenario();
    const { TABULAR_FULL_DOCUMENT_TOKEN_LIMIT } =
      await import('../../src/modules/tabular-review/tabular-review-estimator.js');
    const irrelevant = 'ordinary unrelated filler prose without the answer';
    const relevant =
      'zzq termination clause requires forty five days written notice';
    const fixture = await startSingleCellRun(world, {
      owner: scenario.owner,
      team: scenario.team,
      projectId: scenario.projectId,
      name: 'Retrieval fallback matrix',
      documentChunks: [irrelevant, relevant],
      sizeBytes: (TABULAR_FULL_DOCUMENT_TOKEN_LIMIT + 10) * 4,
    });
    const calls: {
      messages: readonly { role: 'user'; content: string }[];
    }[] = [];
    const caller = {
      call: async (input: {
        messages: readonly { role: 'user'; content: string }[];
      }) => {
        calls.push(input);
        return {
          output: {
            cell_000: {
              value: 'Forty five days written notice',
              citations: [
                {
                  chunkIndex: 1,
                  page: null,
                  paragraph: null,
                  excerpt: 'forty five days written notice',
                },
              ],
            },
          },
          usage: { inputTokens: 80, outputTokens: 20, cachedInputTokens: 0 },
          costUsd: '0.0001',
        };
      },
    };
    const { TabularStructuredRowExtractor } =
      await import('../../src/modules/tabular-review/tabular-structured-row-extractor.js');
    const { TabularExtractionWorker } =
      await import('../../src/modules/tabular-review/tabular-extraction-worker.js');
    const worker = new TabularExtractionWorker(
      database,
      new TabularStructuredRowExtractor(database, caller),
    );
    const permit = {
      orgId: scenario.team.id,
      slot: 0,
      leaseMs: 1000,
      ownerReference: {
        orgId: scenario.team.id,
        slot: 0,
        ownerToken: randomUUID(),
      },
      renew: async () => 'renewed' as const,
      release: async () => true,
      releaseChecked: async () => 'released' as const,
    };
    await expect(
      worker.execute(
        {
          outboxId: randomUUID(),
          type: 'tabular.extract.v1',
          ctx: { orgId: scenario.team.id, userId: scenario.owner.userId },
          payload: {
            reviewId: fixture.reviewId,
            runId: fixture.run.id,
            rowId: fixture.rowId,
            generation: fixture.run.generation,
          },
        },
        { signal: new AbortController().signal, permit },
      ),
    ).resolves.toEqual({ kind: 'done' });
    expect(calls).toHaveLength(1);
    const prompt = calls[0]!.messages[0]!.content;
    expect(prompt).toContain('Context mode: retrieved excerpts');
    expect(prompt).toContain(relevant);
    expect(prompt).not.toContain(irrelevant);
  } finally {
    await database.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('exhausted extraction retries settle unfinished row cells as provider errors', async ({
  services,
}) => {
  const world = await boot(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await world.scenario();
    const fixture = await startSingleCellRun(world, {
      owner: scenario.owner,
      team: scenario.team,
      projectId: scenario.projectId,
      name: 'Exhausted extraction matrix',
    });
    const { TabularExtractionWorker } =
      await import('../../src/modules/tabular-review/tabular-extraction-worker.js');
    const worker = new TabularExtractionWorker(database, {
      extractRow: async () => undefined,
    });
    const job = {
      outboxId: randomUUID(),
      type: 'tabular.extract.v1' as const,
      ctx: { orgId: scenario.team.id, userId: scenario.owner.userId },
      payload: {
        reviewId: fixture.reviewId,
        runId: fixture.run.id,
        rowId: fixture.rowId,
        generation: fixture.run.generation,
      },
    };
    await expect(worker.exhausted(job)).resolves.toBe('done');
    const detail = await world.api(
      scenario.owner,
      'GET',
      `/api/tabular-reviews/${fixture.reviewId}`,
    );
    expect(detail.json.cells).toEqual([
      expect.objectContaining({
        status: 'error',
        value: null,
        citations: [],
      }),
    ]);
    const runRow = await world.pools.migrator.query<{
      status: string;
      completed_cell_count: number;
      error_cell_count: number;
      actual_model_calls: number;
    }>(
      `SELECT status,completed_cell_count,error_cell_count,actual_model_calls
       FROM app.tabular_runs WHERE org_id=$1 AND review_id=$2 AND id=$3`,
      [scenario.team.id, fixture.reviewId, fixture.run.id],
    );
    expect(runRow.rows[0]).toEqual({
      status: 'completed_with_errors',
      completed_cell_count: 0,
      error_cell_count: 1,
      actual_model_calls: 0,
    });
    const cellRow = await world.pools.migrator.query<{
      error_code: string | null;
      input_tokens: number | null;
      output_tokens: number | null;
      cost_usd: string | null;
    }>(
      `SELECT error_code,input_tokens,output_tokens,cost_usd::text
       FROM app.tabular_cells WHERE org_id=$1 AND review_id=$2 AND row_id=$3`,
      [scenario.team.id, fixture.reviewId, fixture.rowId],
    );
    expect(cellRow.rows[0]).toEqual({
      error_code: 'AI_PROVIDER_UNAVAILABLE',
      input_tokens: null,
      output_tokens: null,
      cost_usd: null,
    });
  } finally {
    await database.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('concurrent duplicate extraction deliveries settle usage once in a multi-row run', async ({
  services,
}) => {
  const world = await boot(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 4,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await world.scenario();
    const review = await world.api(
      scenario.owner,
      'POST',
      '/api/tabular-reviews',
      { name: 'Duplicate extraction matrix', matterId: scenario.projectId },
    );
    const reviewId = review.json.id as string;
    const rowIds: string[] = [];
    for (const [position, label] of [
      [0, 'Duplicate extraction source A.pdf'],
      [1, 'Duplicate extraction source B.pdf'],
    ] as const) {
      const version = await world.seedDocumentVersion({
        orgId: scenario.team.id,
        projectId: scenario.projectId,
        uploader: scenario.owner,
        displayName: label,
        documentText:
          'The agreement may be terminated with thirty days written notice.',
      });
      const row = await world.api(
        scenario.owner,
        'POST',
        `/api/tabular-reviews/${reviewId}/rows`,
        { documentVersionId: version.versionId, position },
      );
      expect(row.status).toBe(201);
      rowIds.push(row.json.id as string);
    }
    const column = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/columns`,
      {
        label: 'Termination',
        question: 'How can the agreement be terminated?',
        outputType: 'text',
        position: 0,
      },
    );
    expect(column.status).toBe(201);
    const estimateResponse = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs/estimate`,
      { overwriteManualEdits: false },
    );
    const estimate = TabularRunEstimateSchema.parse(estimateResponse.json);
    const started = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs`,
      { estimateVersion: estimate.version, overwriteManualEdits: false },
    );
    const run = TabularRunSchema.parse(started.json);
    const caller = {
      call: async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
        return {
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
          usage: { inputTokens: 101, outputTokens: 23, cachedInputTokens: 17 },
          costUsd: '0.000123',
        };
      },
    };
    const { TabularStructuredRowExtractor } =
      await import('../../src/modules/tabular-review/tabular-structured-row-extractor.js');
    const { TabularExtractionWorker } =
      await import('../../src/modules/tabular-review/tabular-extraction-worker.js');
    const worker = new TabularExtractionWorker(
      database,
      new TabularStructuredRowExtractor(database, caller),
    );
    const permit = {
      orgId: scenario.team.id,
      slot: 0,
      leaseMs: 1000,
      ownerReference: {
        orgId: scenario.team.id,
        slot: 0,
        ownerToken: randomUUID(),
      },
      renew: async () => 'renewed' as const,
      release: async () => true,
      releaseChecked: async () => 'released' as const,
    };
    const job = {
      outboxId: randomUUID(),
      type: 'tabular.extract.v1' as const,
      ctx: { orgId: scenario.team.id, userId: scenario.owner.userId },
      payload: {
        reviewId,
        runId: run.id,
        rowId: rowIds[0]!,
        generation: run.generation,
      },
    };
    await expect(
      Promise.all([
        worker.execute(job, {
          signal: new AbortController().signal,
          permit,
        }),
        worker.execute(job, {
          signal: new AbortController().signal,
          permit,
        }),
      ]),
    ).resolves.toEqual([{ kind: 'done' }, { kind: 'done' }]);
    const runRow = await world.pools.migrator.query<{
      status: string;
      completed_cell_count: number;
      error_cell_count: number;
      actual_model_calls: number;
      actual_input_tokens: number;
      actual_output_tokens: number;
      actual_cached_input_tokens: number;
      actual_cost_usd: string;
    }>(
      `SELECT status,completed_cell_count,error_cell_count,actual_model_calls,
        actual_input_tokens,actual_output_tokens,actual_cached_input_tokens,actual_cost_usd::text
       FROM app.tabular_runs WHERE org_id=$1 AND review_id=$2 AND id=$3`,
      [scenario.team.id, reviewId, run.id],
    );
    expect(runRow.rows[0]).toEqual({
      status: 'running',
      completed_cell_count: 1,
      error_cell_count: 0,
      actual_model_calls: 1,
      actual_input_tokens: 101,
      actual_output_tokens: 23,
      actual_cached_input_tokens: 17,
      actual_cost_usd: '0.000123',
    });
  } finally {
    await database.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('retryable provider failure leaves running cells available for a successful retry', async ({
  services,
}) => {
  const world = await boot(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await world.scenario();
    const fixture = await startSingleCellRun(world, {
      owner: scenario.owner,
      team: scenario.team,
      projectId: scenario.projectId,
      name: 'Retryable provider extraction matrix',
    });
    let attempts = 0;
    const caller = {
      call: async () => {
        attempts += 1;
        if (attempts === 1)
          throw {
            statusCode: 503,
            message: 'K1-private provider response body',
          };
        return {
          output: {
            cell_000: {
              value: 'With thirty days written notice',
              citations: [],
            },
          },
          usage: { inputTokens: 101, outputTokens: 23, cachedInputTokens: 17 },
          costUsd: '0.000123',
        };
      },
    };
    const { TabularStructuredRowExtractor } =
      await import('../../src/modules/tabular-review/tabular-structured-row-extractor.js');
    const { TabularExtractionWorker } =
      await import('../../src/modules/tabular-review/tabular-extraction-worker.js');
    const worker = new TabularExtractionWorker(
      database,
      new TabularStructuredRowExtractor(database, caller),
    );
    const permit = {
      orgId: scenario.team.id,
      slot: 0,
      leaseMs: 1000,
      ownerReference: {
        orgId: scenario.team.id,
        slot: 0,
        ownerToken: randomUUID(),
      },
      renew: async () => 'renewed' as const,
      release: async () => true,
      releaseChecked: async () => 'released' as const,
    };
    const job = {
      outboxId: randomUUID(),
      type: 'tabular.extract.v1' as const,
      ctx: { orgId: scenario.team.id, userId: scenario.owner.userId },
      payload: {
        reviewId: fixture.reviewId,
        runId: fixture.run.id,
        rowId: fixture.rowId,
        generation: fixture.run.generation,
      },
    };
    const context = { signal: new AbortController().signal, permit };
    await expect(worker.execute(job, context)).rejects.toThrow(
      /^Tabular extraction provider unavailable$/,
    );
    const cellAfterFailure = await world.pools.migrator.query<{
      status: string;
      error_code: string | null;
    }>(
      `SELECT status,error_code FROM app.tabular_cells
       WHERE org_id=$1 AND review_id=$2 AND row_id=$3`,
      [scenario.team.id, fixture.reviewId, fixture.rowId],
    );
    expect(cellAfterFailure.rows[0]).toEqual({
      status: 'running',
      error_code: null,
    });
    const failureUsage = await world.pools.migrator.query<{
      outcome: string;
      reported_input_tokens: number | null;
    }>(
      `SELECT outcome,reported_input_tokens FROM app.usage_events
       WHERE org_id=$1 AND run_id=$2 ORDER BY created_at,attempt_id`,
      [scenario.team.id, fixture.run.id],
    );
    expect(failureUsage.rows).toEqual([
      { outcome: 'unknown', reported_input_tokens: null },
    ]);
    await expect(worker.execute(job, context)).resolves.toEqual({
      kind: 'done',
    });
    expect(attempts).toBe(2);
    const runRow = await world.pools.migrator.query<{
      status: string;
      actual_model_calls: number;
      actual_input_tokens: number;
      actual_cost_usd: string;
    }>(
      `SELECT status,actual_model_calls,actual_input_tokens,actual_cost_usd::text
       FROM app.tabular_runs WHERE org_id=$1 AND review_id=$2 AND id=$3`,
      [scenario.team.id, fixture.reviewId, fixture.run.id],
    );
    expect(runRow.rows[0]).toEqual({
      status: 'completed',
      actual_model_calls: 1,
      actual_input_tokens: 101,
      actual_cost_usd: '0.000123',
    });
    const usageRows = await world.pools.migrator.query<{
      outcome: string;
      reported_input_tokens: number | null;
      cached_input_tokens: number | null;
    }>(
      `SELECT outcome,reported_input_tokens,cached_input_tokens
       FROM app.usage_events
       WHERE org_id=$1 AND run_id=$2 ORDER BY created_at,attempt_id`,
      [scenario.team.id, fixture.run.id],
    );
    expect(usageRows.rows).toEqual([
      {
        outcome: 'unknown',
        reported_input_tokens: null,
        cached_input_tokens: null,
      },
      {
        outcome: 'succeeded',
        reported_input_tokens: 101,
        cached_input_tokens: 17,
      },
    ]);
  } finally {
    await database.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('nonretryable provider auth failure settles safe cell errors without raw provider detail', async ({
  services,
}) => {
  const world = await boot(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await world.scenario();
    const fixture = await startSingleCellRun(world, {
      owner: scenario.owner,
      team: scenario.team,
      projectId: scenario.projectId,
      name: 'Provider auth extraction matrix',
    });
    const caller = {
      call: async () => {
        throw {
          statusCode: 401,
          message: 'K1-private provider credential response',
        };
      },
    };
    const { TabularStructuredRowExtractor } =
      await import('../../src/modules/tabular-review/tabular-structured-row-extractor.js');
    const { TabularExtractionWorker } =
      await import('../../src/modules/tabular-review/tabular-extraction-worker.js');
    const worker = new TabularExtractionWorker(
      database,
      new TabularStructuredRowExtractor(database, caller),
    );
    const permit = {
      orgId: scenario.team.id,
      slot: 0,
      leaseMs: 1000,
      ownerReference: {
        orgId: scenario.team.id,
        slot: 0,
        ownerToken: randomUUID(),
      },
      renew: async () => 'renewed' as const,
      release: async () => true,
      releaseChecked: async () => 'released' as const,
    };
    await expect(
      worker.execute(
        {
          outboxId: randomUUID(),
          type: 'tabular.extract.v1',
          ctx: { orgId: scenario.team.id, userId: scenario.owner.userId },
          payload: {
            reviewId: fixture.reviewId,
            runId: fixture.run.id,
            rowId: fixture.rowId,
            generation: fixture.run.generation,
          },
        },
        { signal: new AbortController().signal, permit },
      ),
    ).resolves.toEqual({ kind: 'done' });
    const detail = await world.api(
      scenario.owner,
      'GET',
      `/api/tabular-reviews/${fixture.reviewId}`,
    );
    expect(detail.json.cells).toEqual([
      expect.objectContaining({ status: 'error', value: null, citations: [] }),
    ]);
    expect(JSON.stringify(detail.json)).not.toContain('K1-private');
    const rows = await world.pools.migrator.query<{
      cell_error: string | null;
      run_status: string;
      error_cell_count: number;
      actual_model_calls: number;
      actual_input_tokens: number;
      actual_cost_usd: string;
    }>(
      `SELECT c.error_code AS cell_error,r.status AS run_status,r.error_cell_count,
        r.actual_model_calls,r.actual_input_tokens,r.actual_cost_usd::text
       FROM app.tabular_cells c
       JOIN app.tabular_runs r ON r.org_id=c.org_id AND r.review_id=c.review_id AND r.id=$3
       WHERE c.org_id=$1 AND c.review_id=$2 AND c.row_id=$4`,
      [scenario.team.id, fixture.reviewId, fixture.run.id, fixture.rowId],
    );
    expect(rows.rows[0]).toEqual({
      cell_error: 'AI_PROVIDER_AUTH',
      run_status: 'completed_with_errors',
      error_cell_count: 1,
      actual_model_calls: 1,
      actual_input_tokens: 0,
      actual_cost_usd: '0',
    });
  } finally {
    await database.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('extraction citations persist F8 verified unverified low-confidence and anchor-mismatch states', async ({
  services,
}) => {
  const world = await boot(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await world.scenario();
    const fixture = await startSingleCellRun(world, {
      owner: scenario.owner,
      team: scenario.team,
      projectId: scenario.projectId,
      name: 'Citation verification matrix',
      documentChunks: [
        'The agreement may be terminated with thirty days written notice.',
        'low confidence evidence appears in the scan.',
      ],
    });
    await world.pools.migrator.query(
      `UPDATE app.document_chunks
       SET anchor=$3::jsonb,page_no=2
       WHERE org_id=$1 AND document_version_id=$2 AND chunk_index=0`,
      [
        scenario.team.id,
        fixture.documentVersionId,
        JSON.stringify({
          pageStart: 2,
          pageEnd: 2,
          paragraphStart: 3,
          paragraphEnd: 3,
        }),
      ],
    );
    await world.pools.migrator.query(
      `UPDATE app.document_chunks
       SET anchor=$3::jsonb,page_no=4,ocr_low_confidence=true
       WHERE org_id=$1 AND document_version_id=$2 AND chunk_index=1`,
      [
        scenario.team.id,
        fixture.documentVersionId,
        JSON.stringify({
          pageStart: 4,
          pageEnd: 4,
          paragraphStart: 1,
          paragraphEnd: 1,
        }),
      ],
    );
    const caller = {
      call: async () => ({
        output: {
          cell_000: {
            value: 'With thirty days written notice',
            citations: [
              {
                chunkIndex: 0,
                page: 2,
                paragraph: 3,
                excerpt: 'thirty days written notice',
              },
              {
                chunkIndex: 0,
                page: 1,
                paragraph: 3,
                excerpt: 'agreement may be terminated',
              },
              {
                chunkIndex: 0,
                page: 2,
                paragraph: 3,
                excerpt: 'not present verbatim',
              },
              {
                chunkIndex: 1,
                page: 4,
                paragraph: 1,
                excerpt: 'low confidence evidence',
              },
            ],
          },
        },
        usage: { inputTokens: 101, outputTokens: 23, cachedInputTokens: 17 },
        costUsd: '0.000123',
      }),
    };
    const { TabularStructuredRowExtractor } =
      await import('../../src/modules/tabular-review/tabular-structured-row-extractor.js');
    const { TabularExtractionWorker } =
      await import('../../src/modules/tabular-review/tabular-extraction-worker.js');
    const worker = new TabularExtractionWorker(
      database,
      new TabularStructuredRowExtractor(database, caller),
    );
    const permit = {
      orgId: scenario.team.id,
      slot: 0,
      leaseMs: 1000,
      ownerReference: {
        orgId: scenario.team.id,
        slot: 0,
        ownerToken: randomUUID(),
      },
      renew: async () => 'renewed' as const,
      release: async () => true,
      releaseChecked: async () => 'released' as const,
    };
    await expect(
      worker.execute(
        {
          outboxId: randomUUID(),
          type: 'tabular.extract.v1',
          ctx: { orgId: scenario.team.id, userId: scenario.owner.userId },
          payload: {
            reviewId: fixture.reviewId,
            runId: fixture.run.id,
            rowId: fixture.rowId,
            generation: fixture.run.generation,
          },
        },
        { signal: new AbortController().signal, permit },
      ),
    ).resolves.toEqual({ kind: 'done' });
    const detail = await world.api(
      scenario.owner,
      'GET',
      `/api/tabular-reviews/${fixture.reviewId}`,
    );
    expect(detail.json.cells).toHaveLength(1);
    expect(detail.json.cells[0].verificationState).toBe('unverified');
    expect(detail.json.cells[0].citations).toEqual([
      expect.objectContaining({
        excerpt: 'thirty days written notice',
        verificationState: 'verified',
      }),
      expect.objectContaining({
        excerpt: 'agreement may be terminated',
        verificationState: 'unverified',
      }),
      expect.objectContaining({
        excerpt: 'not present verbatim',
        verificationState: 'unverified',
      }),
      expect.objectContaining({
        excerpt: 'low confidence evidence',
        verificationState: 'low_confidence',
      }),
    ]);
  } finally {
    await database.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('manual cell edit validates typed value, optimistic version, capability, and overwrite re-extraction', async ({
  services,
}) => {
  const world = await boot(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await world.scenario();
    const fixture = await startSingleCellRun(world, {
      owner: scenario.owner,
      team: scenario.team,
      projectId: scenario.projectId,
      name: 'Manual edit matrix',
    });
    const editPath = `/api/tabular-reviews/${fixture.reviewId}/cells/${fixture.rowId}/${fixture.columnId}`;
    const before = await world.api(scenario.owner, 'GET', editPath);
    expect(before.status).toBe(200);
    expect(before.json.version).toBeGreaterThanOrEqual(1);

    const denied = await world.api(scenario.viewer, 'PATCH', editPath, {
      value: { type: 'text', text: 'Viewer write' },
      expectedVersion: before.json.version,
    });
    expect([403, 404]).toContain(denied.status);

    const wrongType = await world.api(scenario.owner, 'PATCH', editPath, {
      value: { type: 'number', value: 5 },
      expectedVersion: before.json.version,
    });
    expect(wrongType.status).toBe(400);

    const staleVersion = await world.api(scenario.owner, 'PATCH', editPath, {
      value: { type: 'text', text: 'Manual answer' },
      expectedVersion: before.json.version + 9,
    });
    expect(staleVersion.status).toBe(409);

    const edited = await world.api(scenario.owner, 'PATCH', editPath, {
      value: { type: 'text', text: 'Manual answer' },
      expectedVersion: before.json.version,
      note: 'Reviewed against the signed copy',
    });
    expect(edited.status).toBe(200);
    expect(edited.json).toEqual(
      expect.objectContaining({
        status: 'done',
        manuallyEdited: true,
        manualNote: 'Reviewed against the signed copy',
        verificationState: 'not_applicable',
        citations: [],
        value: { type: 'text', text: 'Manual answer' },
        version: before.json.version + 1,
      }),
    );

    const conflicted = await world.api(scenario.owner, 'PATCH', editPath, {
      value: { type: 'text', text: 'Second edit' },
      expectedVersion: before.json.version,
    });
    expect(conflicted.status).toBe(409);

    // A run without overwrite preserves the manual value even though the
    // cell is a valid extraction target shape.
    const firstEstimate = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${fixture.reviewId}/runs/estimate`,
      { overwriteManualEdits: false },
    );
    expect(firstEstimate.json.targetCellCount).toBe(0);

    // Overwrite without the confirmation token is rejected; with the token
    // the manual done cell becomes an extraction target again.
    const noTokenEstimate = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${fixture.reviewId}/runs/estimate`,
      { overwriteManualEdits: true },
    );
    expect(noTokenEstimate.json.targetCellCount).toBe(1);
    const noToken = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${fixture.reviewId}/runs`,
      {
        estimateVersion: noTokenEstimate.json.version,
        overwriteManualEdits: true,
      },
    );
    expect(noToken.status).toBe(400);
    const cancelledOriginal = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${fixture.reviewId}/runs/${fixture.run.id}/cancel`,
      {},
    );
    expect(cancelledOriginal.status).toBe(200);
    const confirmed = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${fixture.reviewId}/runs`,
      {
        estimateVersion: noTokenEstimate.json.version,
        overwriteManualEdits: true,
        overwriteConfirmationToken: 'overwrite-confirmed',
      },
    );
    expect(confirmed.status).toBe(201);
    const rerun = TabularRunSchema.parse(confirmed.json);
    const caller = {
      call: async () => ({
        output: {
          cell_000: { value: 'Re-extracted answer', citations: [] },
        },
        usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0 },
        costUsd: '0.00001',
      }),
    };
    const { TabularStructuredRowExtractor } =
      await import('../../src/modules/tabular-review/tabular-structured-row-extractor.js');
    const { TabularExtractionWorker } =
      await import('../../src/modules/tabular-review/tabular-extraction-worker.js');
    const worker = new TabularExtractionWorker(
      database,
      new TabularStructuredRowExtractor(database, caller),
    );
    await expect(
      worker.execute(
        {
          outboxId: randomUUID(),
          type: 'tabular.extract.v1',
          ctx: { orgId: scenario.team.id, userId: scenario.owner.userId },
          payload: {
            reviewId: fixture.reviewId,
            runId: rerun.id,
            rowId: fixture.rowId,
            generation: rerun.generation,
          },
        },
        {
          signal: new AbortController().signal,
          permit: {
            orgId: scenario.team.id,
            slot: 0,
            leaseMs: 1000,
            ownerReference: {
              orgId: scenario.team.id,
              slot: 0,
              ownerToken: randomUUID(),
            },
            renew: async () => 'renewed' as const,
            release: async () => true,
            releaseChecked: async () => 'released' as const,
          },
        },
      ),
    ).resolves.toEqual({ kind: 'done' });
    const after = await world.api(scenario.owner, 'GET', editPath);
    expect(after.json.value).toEqual({
      type: 'text',
      text: 'Re-extracted answer',
    });
    expect(after.json.manuallyEdited).toBe(false);
  } finally {
    await database.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('manual edit before extraction snapshot reconciles the run terminally', async ({
  services,
}) => {
  const world = await boot(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await world.scenario();
    const fixture = await startSingleCellRun(world, {
      owner: scenario.owner,
      team: scenario.team,
      projectId: scenario.projectId,
      name: 'Manual edit before extraction matrix',
    });
    const editPath = `/api/tabular-reviews/${fixture.reviewId}/cells/${fixture.rowId}/${fixture.columnId}`;
    const before = await world.api(scenario.owner, 'GET', editPath);
    const edited = await world.api(scenario.owner, 'PATCH', editPath, {
      value: { type: 'text', text: 'Manual override before extraction' },
      expectedVersion: before.json.version,
    });
    expect(edited.status).toBe(200);
    let modelCalls = 0;
    const caller = {
      call: async () => {
        modelCalls += 1;
        throw new Error('model must not be called for a manual-only row');
      },
    };
    const { TabularStructuredRowExtractor } =
      await import('../../src/modules/tabular-review/tabular-structured-row-extractor.js');
    const { TabularExtractionWorker } =
      await import('../../src/modules/tabular-review/tabular-extraction-worker.js');
    const worker = new TabularExtractionWorker(
      database,
      new TabularStructuredRowExtractor(database, caller),
    );
    await expect(
      worker.execute(
        {
          outboxId: randomUUID(),
          type: 'tabular.extract.v1',
          ctx: { orgId: scenario.team.id, userId: scenario.owner.userId },
          payload: {
            reviewId: fixture.reviewId,
            runId: fixture.run.id,
            rowId: fixture.rowId,
            generation: fixture.run.generation,
          },
        },
        {
          signal: new AbortController().signal,
          permit: {
            orgId: scenario.team.id,
            slot: 0,
            leaseMs: 1000,
            ownerReference: {
              orgId: scenario.team.id,
              slot: 0,
              ownerToken: randomUUID(),
            },
            renew: async () => 'renewed' as const,
            release: async () => true,
            releaseChecked: async () => 'released' as const,
          },
        },
      ),
    ).resolves.toEqual({ kind: 'done' });
    expect(modelCalls).toBe(0);
    const runRow = await world.pools.migrator.query<{ status: string }>(
      `SELECT status FROM app.tabular_runs
       WHERE org_id=$1 AND review_id=$2 AND id=$3`,
      [scenario.team.id, fixture.reviewId, fixture.run.id],
    );
    expect(['completed', 'completed_with_errors']).toContain(
      runRow.rows[0]?.status,
    );
  } finally {
    await database.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('manual edit landing during extraction is not overwritten by run completion', async ({
  services,
}) => {
  const world = await boot(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await world.scenario();
    const fixture = await startSingleCellRun(world, {
      owner: scenario.owner,
      team: scenario.team,
      projectId: scenario.projectId,
      name: 'Manual edit race matrix',
    });
    const editPath = `/api/tabular-reviews/${fixture.reviewId}/cells/${fixture.rowId}/${fixture.columnId}`;
    const before = await world.api(scenario.owner, 'GET', editPath);
    let releaseModel!: () => void;
    const modelGate = new Promise<void>((resolve) => {
      releaseModel = resolve;
    });
    const caller = {
      call: async () => {
        await modelGate;
        return {
          output: {
            cell_000: { value: 'Extraction answer', citations: [] },
          },
          usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0 },
          costUsd: '0.00001',
        };
      },
    };
    const { TabularStructuredRowExtractor } =
      await import('../../src/modules/tabular-review/tabular-structured-row-extractor.js');
    const { TabularExtractionWorker } =
      await import('../../src/modules/tabular-review/tabular-extraction-worker.js');
    const worker = new TabularExtractionWorker(
      database,
      new TabularStructuredRowExtractor(database, caller),
    );
    const execution = worker.execute(
      {
        outboxId: randomUUID(),
        type: 'tabular.extract.v1',
        ctx: { orgId: scenario.team.id, userId: scenario.owner.userId },
        payload: {
          reviewId: fixture.reviewId,
          runId: fixture.run.id,
          rowId: fixture.rowId,
          generation: fixture.run.generation,
        },
      },
      {
        signal: new AbortController().signal,
        permit: {
          orgId: scenario.team.id,
          slot: 0,
          leaseMs: 1000,
          ownerReference: {
            orgId: scenario.team.id,
            slot: 0,
            ownerToken: randomUUID(),
          },
          renew: async () => 'renewed' as const,
          release: async () => true,
          releaseChecked: async () => 'released' as const,
        },
      },
    );
    // The model call is in flight; the user edits the running cell.
    const edited = await world.api(scenario.owner, 'PATCH', editPath, {
      value: { type: 'text', text: 'Manual override during run' },
      expectedVersion: before.json.version,
    });
    expect(edited.status).toBe(200);
    releaseModel();
    await expect(execution).resolves.toEqual({ kind: 'done' });
    const after = await world.api(scenario.owner, 'GET', editPath);
    expect(after.json.value).toEqual({
      type: 'text',
      text: 'Manual override during run',
    });
    expect(after.json.manuallyEdited).toBe(true);
    // The run must still reconcile to a terminal state rather than sticking
    // in running when its extraction write loses the race.
    const runRow = await world.pools.migrator.query<{ status: string }>(
      `SELECT status FROM app.tabular_runs
       WHERE org_id=$1 AND review_id=$2 AND id=$3`,
      [scenario.team.id, fixture.reviewId, fixture.run.id],
    );
    expect(['completed', 'completed_with_errors']).toContain(
      runRow.rows[0]?.status,
    );
  } finally {
    await database.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('cell retry starts a scoped run over error cells only and preserves done cells', async ({
  services,
}) => {
  const world = await boot(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await world.scenario();
    const review = await world.api(
      scenario.owner,
      'POST',
      '/api/tabular-reviews',
      { name: 'Retry matrix', matterId: scenario.projectId },
    );
    const reviewId = review.json.id as string;
    const version = await world.seedDocumentVersion({
      orgId: scenario.team.id,
      projectId: scenario.projectId,
      uploader: scenario.owner,
      displayName: 'retry.pdf',
    });
    const row = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/rows`,
      { documentVersionId: version.versionId, position: 0 },
    );
    const rowId = row.json.id as string;
    for (const [position, label] of [
      [0, 'Termination'],
      [1, 'Governing law'],
    ] as const) {
      const created = await world.api(
        scenario.owner,
        'POST',
        `/api/tabular-reviews/${reviewId}/columns`,
        {
          label,
          question: `${label}?`,
          outputType: 'text',
          position,
        },
      );
      expect(created.status).toBe(201);
    }
    const detail0 = await world.api(
      scenario.owner,
      'GET',
      `/api/tabular-reviews/${reviewId}`,
    );
    const columnIds = detail0.json.columns.map(
      (column: { id: string }) => column.id,
    );
    const estimateResponse = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs/estimate`,
      { overwriteManualEdits: false },
    );
    const estimate = TabularRunEstimateSchema.parse(estimateResponse.json);
    const started = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/runs`,
      {
        estimateVersion: estimate.version,
        overwriteManualEdits: false,
      },
    );
    expect(started.status).toBe(201);
    const run = TabularRunSchema.parse(started.json);
    // First extraction: cell_000 errors (missing), cell_001 completes.
    const firstCaller = {
      call: async () => ({
        output: {
          cell_001: { value: 'Indonesian law', citations: [] },
        },
        usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0 },
        costUsd: '0.00001',
      }),
    };
    const { TabularStructuredRowExtractor } =
      await import('../../src/modules/tabular-review/tabular-structured-row-extractor.js');
    const { TabularExtractionWorker } =
      await import('../../src/modules/tabular-review/tabular-extraction-worker.js');
    const permit = {
      orgId: scenario.team.id,
      slot: 0,
      leaseMs: 1000,
      ownerReference: {
        orgId: scenario.team.id,
        slot: 0,
        ownerToken: randomUUID(),
      },
      renew: async () => 'renewed' as const,
      release: async () => true,
      releaseChecked: async () => 'released' as const,
    };
    const workerFor = (caller: unknown) =>
      new TabularExtractionWorker(
        database,
        new TabularStructuredRowExtractor(
          database,
          caller as ConstructorParameters<
            typeof TabularStructuredRowExtractor
          >[1],
        ),
      );
    await expect(
      workerFor(firstCaller).execute(
        {
          outboxId: randomUUID(),
          type: 'tabular.extract.v1',
          ctx: { orgId: scenario.team.id, userId: scenario.owner.userId },
          payload: {
            reviewId,
            runId: run.id,
            rowId,
            generation: run.generation,
          },
        },
        { signal: new AbortController().signal, permit },
      ),
    ).resolves.toEqual({ kind: 'done' });
    const detail1 = await world.api(
      scenario.owner,
      'GET',
      `/api/tabular-reviews/${reviewId}`,
    );
    const byColumn = new Map<string, TabularCell>(
      detail1.json.cells.map((cell: TabularCell) => [cell.columnId, cell]),
    );
    expect(byColumn.get(columnIds[0])?.status).toBe('error');
    expect(byColumn.get(columnIds[1])?.status).toBe('done');

    // Retry scoped to the error column only.
    const retried = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/cells/retry`,
      { columnIds: [columnIds[0]] },
    );
    expect(retried.status).toBe(201);
    const retryRun = TabularRunSchema.parse(retried.json);
    expect(retryRun.targetCellCount).toBe(1);
    const secondCaller = {
      call: async () => ({
        output: {
          cell_000: { value: 'With notice', citations: [] },
        },
        usage: { inputTokens: 8, outputTokens: 4, cachedInputTokens: 0 },
        costUsd: '0.000008',
      }),
    };
    await expect(
      workerFor(secondCaller).execute(
        {
          outboxId: randomUUID(),
          type: 'tabular.extract.v1',
          ctx: { orgId: scenario.team.id, userId: scenario.owner.userId },
          payload: {
            reviewId,
            runId: retryRun.id,
            rowId,
            generation: retryRun.generation,
          },
        },
        { signal: new AbortController().signal, permit },
      ),
    ).resolves.toEqual({ kind: 'done' });
    const detail2 = await world.api(
      scenario.owner,
      'GET',
      `/api/tabular-reviews/${reviewId}`,
    );
    const final = new Map<string, TabularCell>(
      detail2.json.cells.map((cell: TabularCell) => [cell.columnId, cell]),
    );
    expect(final.get(columnIds[0])?.status).toBe('done');
    expect(final.get(columnIds[0])?.value).toEqual({
      type: 'text',
      text: 'With notice',
    });
    // The previously done cell is untouched: same version, same value.
    expect(final.get(columnIds[1])?.value).toEqual({
      type: 'text',
      text: 'Indonesian law',
    });
    expect(final.get(columnIds[1])?.version).toBe(
      byColumn.get(columnIds[1])?.version,
    );
  } finally {
    await database.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('review SSE streams live cell events, replays cursors, and invalidates stale cursors', async ({
  services,
}) => {
  const world = await boot(services);
  try {
    const scenario = await world.scenario();
    const fixture = await startSingleCellRun(world, {
      owner: scenario.owner,
      team: scenario.team,
      projectId: scenario.projectId,
      name: 'SSE matrix',
    });
    const streamPath = `/api/tabular-reviews/${fixture.reviewId}/events`;
    const connect = (
      actor: { cookieHeaders: Headers },
      lastEventId?: string,
    ) => {
      const headers = new Headers(actor.cookieHeaders);
      headers.set('accept', 'text/event-stream');
      if (lastEventId) headers.set('last-event-id', lastEventId);
      return fetch(`${world.origin}${streamPath}`, { headers });
    };
    // Uniform denial for the outsider before any stream bytes flow.
    const denied = await connect(scenario.outsider);
    expect([403, 404]).toContain(denied.status);
    await denied.body?.cancel();

    const response = await connect(scenario.owner);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const frames: { id?: string; data: string }[] = [];
    const pump = (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        buffer += decoder.decode(value, { stream: true });
        let index;
        while ((index = buffer.indexOf('\n\n')) !== -1) {
          const raw = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          const idLine = raw
            .split('\n')
            .find((line) => line.startsWith('id: '));
          const dataLine = raw
            .split('\n')
            .find((line) => line.startsWith('data: '));
          if (dataLine)
            frames.push({
              ...(idLine ? { id: idLine.slice(4) } : {}),
              data: dataLine.slice(6),
            });
        }
      }
    })();
    const waitFor = async (predicate: () => boolean, label: string) => {
      const deadline = Date.now() + 8000;
      while (!predicate()) {
        if (Date.now() > deadline) throw new Error(`Timed out: ${label}`);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    };

    // A manual edit publishes a live cell_status frame.
    const cell = await world.api(
      scenario.owner,
      'GET',
      `/api/tabular-reviews/${fixture.reviewId}/cells/${fixture.rowId}/${fixture.columnId}`,
    );
    const edited = await world.api(
      scenario.owner,
      'PATCH',
      `/api/tabular-reviews/${fixture.reviewId}/cells/${fixture.rowId}/${fixture.columnId}`,
      {
        value: { type: 'text', text: 'Streamed edit' },
        expectedVersion: cell.json.version,
      },
    );
    expect(edited.status).toBe(200);
    await waitFor(
      () =>
        frames.some((frame) => {
          if (!frame.data.startsWith('{')) return false;
          const event = JSON.parse(frame.data) as {
            type?: string;
            rowId?: string;
          };
          return event.type === 'cell_status' && event.rowId === fixture.rowId;
        }),
      'live cell_status frame',
    );
    const liveFrame = frames.find((frame) =>
      frame.data.includes('cell_status'),
    )!;
    expect(liveFrame.id).toBeTruthy();
    const event = JSON.parse(liveFrame.data) as Record<string, unknown>;
    expect(event.reviewId).toBe(fixture.reviewId);
    expect(JSON.stringify(event)).not.toContain('Streamed edit');
    await reader.cancel();
    await pump.catch(() => undefined);

    // Replay from the live cursor yields no duplicates; replay from a cursor
    // that never existed yields snapshot invalidation instead of silence.
    const replay = await connect(scenario.owner, liveFrame.id);
    expect(replay.status).toBe(200);
    const replayReader = replay.body!.getReader();
    const replayFrames: string[] = [];
    buffer = '';
    const replayPump = (async () => {
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        const { done, value } = await Promise.race([
          replayReader.read(),
          new Promise<{ done: boolean; value?: Uint8Array }>((resolve) =>
            setTimeout(() => resolve({ done: false }), 2500),
          ),
        ]);
        if (done) return;
        if (!value) continue;
        buffer += decoder.decode(value, { stream: true });
        let index;
        while ((index = buffer.indexOf('\n\n')) !== -1) {
          const raw = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          const dataLine = raw
            .split('\n')
            .find((line) => line.startsWith('data: '));
          if (dataLine) replayFrames.push(dataLine.slice(6));
        }
      }
    })();
    await replayPump;
    await replayReader.cancel().catch(() => undefined);
    expect(
      replayFrames.filter((data) => data.includes('cell_status')),
    ).toHaveLength(0);

    const stale = await connect(scenario.owner, '999-999');
    expect(stale.status).toBe(200);
    const staleReader = stale.body!.getReader();
    const staleText = await Promise.race([
      (async () => {
        const { value } = await staleReader.read();
        return decoder.decode(value);
      })(),
      new Promise<string>((resolve) => setTimeout(() => resolve(''), 2500)),
    ]);
    expect(staleText).toContain('snapshot_invalidated');
    await staleReader.cancel().catch(() => undefined);
  } finally {
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('tabular chat context emits bounded deterministic grid summary only for authorized capable runs', async ({
  services,
}) => {
  const world = await boot(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await world.scenario();
    const fixture = await startSingleCellRun(world, {
      owner: scenario.owner,
      team: scenario.team,
      projectId: scenario.projectId,
      name: 'Chat context matrix',
    });
    const { TabularContextProvider } =
      await import('../../src/modules/tabular-review/tabular-context.js');
    const { TabularReviewAccessService } =
      await import('../../src/modules/tabular-review/tabular-review-access.service.js');
    const { TABULAR_CONTEXT_BUDGET } =
      await import('../../src/modules/chat/chat-profiles.js');
    const providerFor = () =>
      new TabularContextProvider(
        database,
        new TabularReviewAccessService(database),
      );
    const seedChatRun = async (
      userId: string,
      capabilities: readonly string[],
    ) => {
      const chatId = randomUUID();
      const runId = randomUUID();
      await world.pools.migrator.query(
        `INSERT INTO app.chats (id,org_id,owner_user_id) VALUES ($1,$2,$3)`,
        [chatId, scenario.team.id, userId],
      );
      await world.pools.migrator.query(
        `INSERT INTO app.tabular_review_chats (org_id,review_id,chat_id,created_by_user_id)
         VALUES ($1,$2,$3,$4)`,
        [scenario.team.id, fixture.reviewId, chatId, userId],
      );
      await world.pools.migrator.query(
        `INSERT INTO app.ai_runs
           (id,org_id,initiating_user_id,profile_id,profile_version,resolved_config,
            model_id,input_text,status,input_budget_tokens,output_budget_tokens)
         VALUES ($1,$2,$3,'tabular-chat',1,$4::jsonb,'openai/gpt-6-luna','Summarize this review','queued',1000,100)`,
        [
          runId,
          scenario.team.id,
          userId,
          JSON.stringify({
            resourceIds: [chatId],
            effectiveCapabilities: capabilities,
          }),
        ],
      );
      return runId;
    };
    const collect = (runId: string, userId: string) =>
      providerFor().collect({
        actor: { orgId: scenario.team.id, userId } as never,
        runId,
        input: Object.freeze({ prompt: 'Summarize this review' }),
        budget: TABULAR_CONTEXT_BUDGET,
      });

    // Capable authorized run: one bounded piece with deterministic grid data.
    const ownerRun = await seedChatRun(scenario.owner.userId, [
      'chat.ask',
      'tabular.read',
    ]);
    const pieces = await collect(ownerRun, scenario.owner.userId);
    expect(pieces).toHaveLength(1);
    expect(pieces[0]!.label).toBe('tabular');
    expect(pieces[0]!.text).toContain('Chat context matrix');
    expect(pieces[0]!.text).toContain('Termination (text)');
    expect(pieces[0]!.text).toContain('[pending]');
    expect(Buffer.byteLength(JSON.stringify(pieces))).toBeLessThanOrEqual(
      TABULAR_CONTEXT_BUDGET,
    );
    // Deterministic ordering: two collections are byte-identical.
    const again = await collect(ownerRun, scenario.owner.userId);
    expect(again[0]!.text).toBe(pieces[0]!.text);

    // Capability-less run: zero pieces — the inactive envelope discipline.
    const incapableRun = await seedChatRun(scenario.owner.userId, ['chat.ask']);
    expect(await collect(incapableRun, scenario.owner.userId)).toEqual([]);

    // Access revoked after linking: outsider's chat linked directly emits
    // nothing because the access service denies standalone/matter access.
    const outsiderRun = await seedChatRun(scenario.outsider.userId, [
      'tabular.read',
    ]);
    expect(await collect(outsiderRun, scenario.outsider.userId)).toEqual([]);

    // Unlinked run: zero pieces.
    const unlinkedRun = randomUUID();
    await world.pools.migrator.query(
      `INSERT INTO app.ai_runs
         (id,org_id,initiating_user_id,profile_id,profile_version,resolved_config,
          model_id,input_text,status,input_budget_tokens,output_budget_tokens)
       VALUES ($1,$2,$3,'tabular-chat',1,$4::jsonb,'openai/gpt-6-luna','Hi','queued',1000,100)`,
      [
        unlinkedRun,
        scenario.team.id,
        scenario.owner.userId,
        JSON.stringify({
          resourceIds: [],
          effectiveCapabilities: ['tabular.read'],
        }),
      ],
    );
    expect(await collect(unlinkedRun, scenario.owner.userId)).toEqual([]);
  } finally {
    await database.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('xlsx export endpoints return the shared contract shape', async ({
  services,
}) => {
  const world = await boot(services);
  try {
    const scenario = await world.scenario();
    const fixture = await startSingleCellRun(world, {
      owner: scenario.owner,
      team: scenario.team,
      projectId: scenario.projectId,
      name: 'Export contract shape',
    });
    const created = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${fixture.reviewId}/exports`,
      {},
    );
    expect(created.status).toBe(201);
    expect(
      TabularExportSchema.safeParse(created.json).success,
      JSON.stringify(created.json),
    ).toBe(true);
    expect(created.json).toMatchObject({
      reviewId: fixture.reviewId,
      status: 'queued',
      completedAt: null,
      expiresAt: null,
    });

    const status = await world.api(
      scenario.owner,
      'GET',
      `/api/tabular-reviews/${fixture.reviewId}/exports/${created.json.id}`,
    );
    expect(status.status).toBe(200);
    expect(
      TabularExportSchema.safeParse(status.json).success,
      JSON.stringify(status.json),
    ).toBe(true);
    expect(status.json).toMatchObject({
      reviewId: fixture.reviewId,
      status: 'queued',
    });
  } finally {
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('xlsx export worker publishes a terminal ready stream status', async ({
  services,
}) => {
  const world = await boot(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  const { Redis } = await import('ioredis');
  const redis = new Redis(services.valkey.streamsUrl, {
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  const publisher = new ReviewStreamPublisher(
    services.valkey.streamsUrl,
    services.queuePrefix,
  );
  const { S3Storage } =
    await import('../../src/infrastructure/storage/s3-storage.js');
  const { EncryptedObjectStorage, createOrganizationKeyProvider } =
    await import('../../src/infrastructure/storage/index.js');
  const storage = new S3Storage({
    endpoint: services.s3.endpoint,
    bucket: services.s3.bucket,
    region: 'us-east-1',
    credentials: services.s3.credentials,
    healthTimeoutMs: 2000,
  });
  const keys = createOrganizationKeyProvider({
    activeKekKid: 'test-kek',
    resolveKek: () => new Uint8Array(32).fill(7),
  });
  try {
    const scenario = await world.scenario();
    const sourceText = `k1-export-stream-${randomUUID()}`;
    const fixture = await startSingleCellRun(world, {
      owner: scenario.owner,
      team: scenario.team,
      projectId: scenario.projectId,
      name: 'Export stream lifecycle',
      documentText: sourceText,
    });
    const { TabularExportService } =
      await import('../../src/modules/tabular-review/export/tabular-export.service.js');
    const { TabularExportWorker } =
      await import('../../src/modules/tabular-review/export/tabular-export.worker.js');
    const { TabularReviewRepository } =
      await import('../../src/modules/tabular-review/tabular-review.repository.js');
    const { TabularReviewAccessService } =
      await import('../../src/modules/tabular-review/tabular-review-access.service.js');
    const encrypted = new EncryptedObjectStorage(storage);
    const service = new TabularExportService(
      database,
      new TabularReviewAccessService(database),
      encrypted,
      keys,
    );
    const worker = new TabularExportWorker(
      database,
      encrypted,
      keys,
      new TabularReviewRepository(),
      publisher,
    );
    const ownerCtx = {
      orgId: scenario.team.id,
      userId: scenario.owner.userId,
    } as never;
    const requested = await service.requestExport(ownerCtx, fixture.reviewId);

    await worker.executeExport({
      ctx: { orgId: scenario.team.id, userId: scenario.owner.userId },
      payload: { reviewId: fixture.reviewId, exportId: requested.id },
    });

    const streamKey = `${services.queuePrefix}:tabular-review:${fixture.reviewId}:events`;
    const entries = await redis.xrange(streamKey, '-', '+');
    const events = entries.flatMap(([, fields]) => {
      const index = fields.indexOf('event');
      const raw = fields[index + 1];
      if (index === -1 || !raw?.startsWith('{')) return [];
      return [JSON.parse(raw) as Record<string, unknown>];
    });
    const exportEvents = events.filter(
      (event) =>
        event.type === 'export_status' &&
        event.reviewId === fixture.reviewId &&
        event.exportId === requested.id,
    );
    expect(exportEvents.map((event) => event.status)).toEqual(['ready']);
    expect(JSON.stringify(exportEvents)).not.toContain(sourceText);
    expect(JSON.stringify(exportEvents)).not.toContain(
      'How can the agreement be terminated?',
    );
  } finally {
    await publisher.close();
    redis.disconnect();
    await database.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('xlsx export lifecycle encrypts stores and downloads a neutralized workbook', async ({
  services,
}) => {
  const world = await boot(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  const { S3Storage } =
    await import('../../src/infrastructure/storage/s3-storage.js');
  const { EncryptedObjectStorage, createOrganizationKeyProvider } =
    await import('../../src/infrastructure/storage/index.js');
  const storage = new S3Storage({
    endpoint: services.s3.endpoint,
    bucket: services.s3.bucket,
    region: 'us-east-1',
    credentials: services.s3.credentials,
    healthTimeoutMs: 2000,
  });
  const kek = new Uint8Array(32).fill(7);
  const keys = createOrganizationKeyProvider({
    activeKekKid: 'test-kek',
    resolveKek: () => kek,
  });
  try {
    const scenario = await world.scenario();
    const fixture = await startSingleCellRun(world, {
      owner: scenario.owner,
      team: scenario.team,
      projectId: scenario.projectId,
      name: 'Export lifecycle',
    });
    const { TabularExportService } =
      await import('../../src/modules/tabular-review/export/tabular-export.service.js');
    const { TabularExportWorker } =
      await import('../../src/modules/tabular-review/export/tabular-export.worker.js');
    const { TabularReviewRepository } =
      await import('../../src/modules/tabular-review/tabular-review.repository.js');
    const { TabularReviewAccessService } =
      await import('../../src/modules/tabular-review/tabular-review-access.service.js');
    const encrypted = new EncryptedObjectStorage(storage);
    const service = new TabularExportService(
      database,
      new TabularReviewAccessService(database),
      encrypted,
      keys,
    );
    const worker = new TabularExportWorker(
      database,
      encrypted,
      keys,
      new TabularReviewRepository(),
    );
    const ownerCtx = {
      orgId: scenario.team.id,
      userId: scenario.owner.userId,
    } as never;

    const requested = await service.requestExport(ownerCtx, fixture.reviewId);
    expect(requested.status).toBe('queued');

    // Worker executes the delivery exactly like the document-worker consumer.
    await worker.executeExport({
      ctx: { orgId: scenario.team.id, userId: scenario.owner.userId },
      payload: { reviewId: fixture.reviewId, exportId: requested.id },
    });

    const status = await service.exportStatus(
      ownerCtx,
      fixture.reviewId,
      requested.id,
    );
    expect(status.status).toBe('ready');
    expect(status.expiresAt).not.toBeNull();

    const bytes = await service.downloadExport(
      ownerCtx,
      fixture.reviewId,
      requested.id,
    );
    expect(bytes.length).toBeGreaterThan(100);
    const ExcelJS = (await import('exceljs')).default;
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(bytes) as never);
    expect(workbook.getWorksheet('Matrix')).toBeDefined();
    expect(workbook.getWorksheet('Overview')).toBeDefined();
    expect(workbook.getWorksheet('Overview')!.getRow(1).getCell(2).value).toBe(
      'Export lifecycle',
    );

    // Authorization: the outsider cannot read status or bytes.
    const outsiderCtx = {
      orgId: scenario.team.id,
      userId: scenario.outsider.userId,
    } as never;
    await expect(
      service.exportStatus(outsiderCtx, fixture.reviewId, requested.id),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      service.downloadExport(outsiderCtx, fixture.reviewId, requested.id),
    ).rejects.toMatchObject({ status: 404 });
  } finally {
    await database.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('xlsx export worker failure settles the export terminally failed', async ({
  services,
}) => {
  const world = await boot(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  const { S3Storage } =
    await import('../../src/infrastructure/storage/s3-storage.js');
  const { EncryptedObjectStorage, createOrganizationKeyProvider } =
    await import('../../src/infrastructure/storage/index.js');
  const storage = new S3Storage({
    endpoint: services.s3.endpoint,
    bucket: services.s3.bucket,
    region: 'us-east-1',
    credentials: services.s3.credentials,
    healthTimeoutMs: 2000,
  });
  const keys = createOrganizationKeyProvider({
    activeKekKid: 'test-kek',
    resolveKek: () => new Uint8Array(32).fill(7),
  });
  try {
    const scenario = await world.scenario();
    const fixture = await startSingleCellRun(world, {
      owner: scenario.owner,
      team: scenario.team,
      projectId: scenario.projectId,
      name: 'Export failure lifecycle',
    });
    const { TabularExportService } =
      await import('../../src/modules/tabular-review/export/tabular-export.service.js');
    const { TabularExportWorker } =
      await import('../../src/modules/tabular-review/export/tabular-export.worker.js');
    const { TabularReviewRepository } =
      await import('../../src/modules/tabular-review/tabular-review.repository.js');
    const { TabularReviewAccessService } =
      await import('../../src/modules/tabular-review/tabular-review-access.service.js');
    const encrypted = new EncryptedObjectStorage(storage);
    encrypted.writeActive = async () => {
      throw new Error('synthetic storage failure');
    };
    const service = new TabularExportService(
      database,
      new TabularReviewAccessService(database),
      encrypted,
      keys,
    );
    const worker = new TabularExportWorker(
      database,
      encrypted,
      keys,
      new TabularReviewRepository(),
    );
    const ownerCtx = {
      orgId: scenario.team.id,
      userId: scenario.owner.userId,
    } as never;
    const requested = await service.requestExport(ownerCtx, fixture.reviewId);
    await expect(
      worker.executeExport({
        ctx: { orgId: scenario.team.id, userId: scenario.owner.userId },
        payload: { reviewId: fixture.reviewId, exportId: requested.id },
      }),
    ).resolves.toBeUndefined();
    await expect(
      service.exportStatus(ownerCtx, fixture.reviewId, requested.id),
    ).resolves.toMatchObject({
      status: 'failed',
      completedAt: null,
    });
    const failure = await world.pools.migrator.query<{ error_code: string }>(
      'SELECT error_code FROM app.tabular_exports WHERE org_id=$1 AND review_id=$2 AND id=$3',
      [scenario.team.id, fixture.reviewId, requested.id],
    );
    expect(failure.rows[0]?.error_code).toBe('TABULAR_EXPORT_FAILED');
  } finally {
    await database.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('tabular action audit covers every mutation with ids/counts-only K1-safe metadata', async ({
  services,
}) => {
  const world = await boot(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await world.scenario();
    const secretValue = `k1-secret-${randomUUID()}`;
    const secretQuestion = `k1-question-${randomUUID()}`;

    // Standalone share lifecycle: grant, update, revoke are all owner-only and audited.
    const standalone = await world.api(
      scenario.owner,
      'POST',
      '/api/tabular-reviews',
      {
        name: 'Audit standalone',
        matterId: null,
      },
    );
    expect(standalone.status).toBe(201);
    const standaloneId = standalone.json.id as string;
    const granted = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${standaloneId}/shares`,
      { userId: scenario.editor.userId, role: 'viewer' },
    );
    expect(granted.status).toBe(201);
    const updated = await world.api(
      scenario.owner,
      'PATCH',
      `/api/tabular-reviews/${standaloneId}/shares/${scenario.editor.userId}`,
      { role: 'editor' },
    );
    expect(updated.status).toBe(200);
    const editorVisible = await world.api(
      scenario.editor,
      'GET',
      `/api/tabular-reviews/${standaloneId}`,
    );
    expect(editorVisible.status).toBe(200);
    const revoked = await world.api(
      scenario.owner,
      'DELETE',
      `/api/tabular-reviews/${standaloneId}/shares/${scenario.editor.userId}`,
    );
    expect(revoked.status).toBe(204);

    // Matter review: manual edit, run start/cancel, export request/download, delete.
    const fixture = await startSingleCellRun(world, {
      owner: scenario.owner,
      team: scenario.team,
      projectId: scenario.projectId,
      name: 'Audit matter review',
    });
    const detail = await world.api(
      scenario.owner,
      'GET',
      `/api/tabular-reviews/${fixture.reviewId}`,
    );
    const cell = detail.json.cells.find(
      (candidate: { rowId: string; columnId: string }) =>
        candidate.rowId === fixture.rowId &&
        candidate.columnId === fixture.columnId,
    );
    const manual = await world.api(
      scenario.owner,
      'PATCH',
      `/api/tabular-reviews/${fixture.reviewId}/cells/${fixture.rowId}/${fixture.columnId}`,
      {
        value: { type: 'text', text: secretValue },
        expectedVersion: cell.version,
      },
    );
    expect(manual.status).toBe(200);
    const cancelled = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${fixture.reviewId}/runs/${fixture.run.id}/cancel`,
    );
    expect(cancelled.status).toBe(200);

    const { TabularExportService } =
      await import('../../src/modules/tabular-review/export/tabular-export.service.js');
    const { TabularExportWorker } =
      await import('../../src/modules/tabular-review/export/tabular-export.worker.js');
    const { TabularReviewRepository } =
      await import('../../src/modules/tabular-review/tabular-review.repository.js');
    const { TabularReviewAccessService } =
      await import('../../src/modules/tabular-review/tabular-review-access.service.js');
    const { S3Storage } =
      await import('../../src/infrastructure/storage/s3-storage.js');
    const { EncryptedObjectStorage, createOrganizationKeyProvider } =
      await import('../../src/infrastructure/storage/index.js');
    const storage = new S3Storage({
      endpoint: services.s3.endpoint,
      bucket: services.s3.bucket,
      region: 'us-east-1',
      credentials: services.s3.credentials,
      healthTimeoutMs: 2000,
    });
    const encrypted = new EncryptedObjectStorage(storage);
    const keys = createOrganizationKeyProvider({
      activeKekKid: 'test-kek',
      resolveKek: () => new Uint8Array(32).fill(7),
    });
    const exportService = new TabularExportService(
      database,
      new TabularReviewAccessService(database),
      encrypted,
      keys,
    );
    const exportWorker = new TabularExportWorker(
      database,
      encrypted,
      keys,
      new TabularReviewRepository(),
    );
    const ownerCtx = {
      orgId: scenario.team.id,
      userId: scenario.owner.userId,
    } as never;
    const requested = await exportService.requestExport(
      ownerCtx,
      fixture.reviewId,
    );
    await exportWorker.executeExport({
      ctx: { orgId: scenario.team.id, userId: scenario.owner.userId },
      payload: { reviewId: fixture.reviewId, exportId: requested.id },
    });
    const bytes = await exportService.downloadExport(
      ownerCtx,
      fixture.reviewId,
      requested.id,
    );
    expect(bytes.length).toBeGreaterThan(100);

    const deleted = await world.api(
      scenario.owner,
      'DELETE',
      `/api/tabular-reviews/${fixture.reviewId}`,
    );
    expect(deleted.status).toBe(204);

    const audit = await world.pools.migrator.query<{
      type: string;
      outcome: string;
      metadata: Record<string, unknown>;
    }>(
      `SELECT type,outcome,metadata FROM ops.audit_events
       WHERE org_id=$1 AND type='tabular.review_action.v1'
         AND (metadata->>'reviewId'=$2 OR metadata->>'reviewId'=$3)
       ORDER BY occurred_at,event_id`,
      [scenario.team.id, standaloneId, fixture.reviewId],
    );
    const actions = audit.rows.map((row) => row.metadata.action);
    for (const action of [
      'create',
      'share',
      'run_start',
      'manual_edit',
      'run_cancel',
      'export_request',
      'export_download',
      'delete',
    ])
      expect(actions).toContain(action);
    for (const row of audit.rows) {
      expect(row.type).toBe('tabular.review_action.v1');
      expect(row.outcome).toBe('success');
      expect(Object.keys(row.metadata).sort()).toEqual(
        expect.arrayContaining(['action', 'reviewId']),
      );
      expect(Object.keys(row.metadata)).toSatisfy((keys: string[]) =>
        keys.every((key) =>
          [
            'action',
            'reviewId',
            'runId',
            'exportId',
            'targetCellCount',
            'columnCount',
            'rowCount',
          ].includes(key),
        ),
      );
    }
    const serialized = JSON.stringify(audit.rows.map((row) => row.metadata));
    expect(serialized).not.toContain(secretValue);
    expect(serialized).not.toContain(secretQuestion);
    expect(serialized).not.toContain('termination');
    expect(serialized).not.toContain('Audit matter review');
  } finally {
    await database.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('tabular deletion converges export objects stream keys and legal hold atomically', async ({
  services,
}) => {
  const world = await boot(services);
  const { S3Storage } =
    await import('../../src/infrastructure/storage/s3-storage.js');
  const { Redis } = await import('ioredis');
  const storage = new S3Storage({
    endpoint: services.s3.endpoint,
    bucket: services.s3.bucket,
    region: 'us-east-1',
    credentials: services.s3.credentials,
    healthTimeoutMs: 2000,
  });
  const redis = new Redis(services.valkey.streamsUrl, {
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  try {
    const scenario = await world.scenario();
    const created = await world.api(
      scenario.owner,
      'POST',
      '/api/tabular-reviews',
      {
        name: 'Lifecycle standalone',
        matterId: null,
      },
    );
    expect(created.status).toBe(201);
    const reviewId = created.json.id as string;
    const exportId = randomUUID();
    const objectKey = `active/${scenario.team.id}/tabular-exports/${reviewId}/${exportId}`;
    await storage.put(objectKey, new Uint8Array([1, 2, 3, 4]));
    await world.pools.migrator.query(
      `INSERT INTO app.tabular_exports
        (org_id,review_id,id,status,requested_by_user_id,object_key,expires_at,completed_at)
       VALUES ($1,$2,$3,'ready',$4,$5,clock_timestamp()+interval '1 day',clock_timestamp())`,
      [scenario.team.id, reviewId, exportId, scenario.owner.userId, objectKey],
    );
    const crashedExportId = randomUUID();
    const crashedObjectKey = `active/${scenario.team.id}/tabular-exports/${reviewId}/${crashedExportId}`;
    await storage.put(crashedObjectKey, new Uint8Array([5, 6, 7]));
    await world.pools.migrator.query(
      `INSERT INTO app.tabular_exports
        (org_id,review_id,id,status,requested_by_user_id)
       VALUES ($1,$2,$3,'running',$4)`,
      [scenario.team.id, reviewId, crashedExportId, scenario.owner.userId],
    );
    const expectedObjectKeys = [objectKey, crashedObjectKey].sort();
    const streamKey = `${services.queuePrefix}:tabular-review:${reviewId}:events`;
    const publisher = new ReviewStreamPublisher(
      services.valkey.streamsUrl,
      services.queuePrefix,
    );
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await publisher.publish(reviewId, {
        type: 'snapshot_invalidated',
        reviewId,
        reasonCode: 'fixture',
        occurredAt: new Date().toISOString(),
      });
      if ((await redis.exists(streamKey)) === 1) break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(await redis.exists(streamKey)).toBe(1);

    const hold = await world.api(
      scenario.owner,
      'POST',
      `/api/organizations/${scenario.team.id}/legal-holds`,
      { resourceType: 'tabular_review', resourceId: reviewId },
    );
    expect(hold.status).toBe(201);
    const holdId = hold.json.id as string;
    const blocked = await world.api(
      scenario.owner,
      'DELETE',
      `/api/tabular-reviews/${reviewId}`,
    );
    expect(blocked.status).toBe(409);
    expect(blocked.json.error.code).toBe('LEGAL_HOLD_ACTIVE');
    expect(await storage.head(objectKey)).not.toBeNull();
    expect(await redis.exists(streamKey)).toBe(1);
    const surviving = await world.pools.migrator.query(
      'SELECT deleted_at FROM app.tabular_reviews WHERE org_id=$1 AND id=$2',
      [scenario.team.id, reviewId],
    );
    expect(surviving.rows[0].deleted_at).toBeNull();

    const lifted = await world.api(
      scenario.owner,
      'DELETE',
      `/api/organizations/${scenario.team.id}/legal-holds/${holdId}`,
    );
    expect(lifted.status).toBe(200);
    const deleted = await world.api(
      scenario.owner,
      'DELETE',
      `/api/tabular-reviews/${reviewId}`,
    );
    expect(deleted.status).toBe(204);
    const immediateRelational = await world.pools.migrator.query(
      `SELECT count(*)::int AS count FROM app.tabular_reviews
       WHERE org_id=$1 AND id=$2`,
      [scenario.team.id, reviewId],
    );
    expect(immediateRelational.rows[0].count).toBe(0);

    const admitted = await world.pools.migrator.query(
      `SELECT status,object_keys,stream_keys FROM app.lifecycle_deletion_work
       WHERE org_id=$1 AND resource_type='tabular_review' AND resource_id=$2`,
      [scenario.team.id, reviewId],
    );
    expect(admitted.rows).toHaveLength(1);
    expect(admitted.rows[0].status).toBe('running');
    expect([...admitted.rows[0].object_keys].sort()).toEqual(
      expectedObjectKeys,
    );
    expect(admitted.rows[0].stream_keys).toEqual([streamKey]);
    const ledger = await world.pools.migrator.query(
      `SELECT object_keys,stream_keys,cause FROM ops.deletion_ledger
       WHERE org_id=$1 AND resource_type='tabular_review' AND resource_id=$2`,
      [scenario.team.id, reviewId],
    );
    expect(ledger.rows).toHaveLength(1);
    expect([...ledger.rows[0].object_keys].sort()).toEqual(expectedObjectKeys);
    expect(ledger.rows[0].stream_keys).toEqual([streamKey]);
    expect(ledger.rows[0].cause).toBe('review_delete');
    const exportRows = await world.pools.migrator.query(
      'SELECT count(*)::int AS count FROM app.tabular_exports WHERE org_id=$1 AND review_id=$2',
      [scenario.team.id, reviewId],
    );
    expect(exportRows.rows[0].count).toBe(0);

    const { TabularLifecycleCleanupService } =
      await import('../../src/modules/lifecycle/tabular-lifecycle-cleanup.service.js');
    const cleanup = new TabularLifecycleCleanupService(
      services.appUrl,
      storage,
      redis,
    );
    await cleanup.processDue();
    expect(await storage.head(objectKey)).toBeNull();
    expect(await storage.head(crashedObjectKey)).toBeNull();
    expect(await redis.exists(streamKey)).toBe(0);
    try {
      await publisher.publish(reviewId, {
        type: 'snapshot_invalidated',
        reviewId,
        reasonCode: 'late_publication',
        occurredAt: new Date().toISOString(),
      });
    } finally {
      await publisher.close();
    }
    expect(await redis.exists(streamKey)).toBe(0);
    const relational = await world.pools.migrator.query(
      `SELECT count(*)::int AS count FROM app.tabular_reviews
       WHERE org_id=$1 AND id=$2`,
      [scenario.team.id, reviewId],
    );
    expect(relational.rows[0].count).toBe(0);
    const finished = await world.pools.migrator.query(
      `SELECT status,completed_at FROM app.lifecycle_deletion_work
       WHERE org_id=$1 AND resource_type='tabular_review' AND resource_id=$2`,
      [scenario.team.id, reviewId],
    );
    expect(finished.rows[0].status).toBe('completed');
    expect(finished.rows[0].completed_at).not.toBeNull();
    await cleanup.processDue();
    const ledgerAfter = await world.pools.migrator.query(
      `SELECT count(*)::int AS count FROM ops.deletion_ledger
       WHERE org_id=$1 AND resource_type='tabular_review' AND resource_id=$2`,
      [scenario.team.id, reviewId],
    );
    expect(ledgerAfter.rows[0].count).toBe(1);
    await world.pools.migrator.query(
      `SELECT ops.tabular_review_capture_deletion($1,$2,$3,'review_delete',$4,true)`,
      [scenario.team.id, reviewId, scenario.owner.userId, services.queuePrefix],
    );
    const ledgerAfterRetry = await world.pools.migrator.query(
      `SELECT count(*)::int AS count FROM ops.deletion_ledger
       WHERE org_id=$1 AND resource_type='tabular_review' AND resource_id=$2`,
      [scenario.team.id, reviewId],
    );
    expect(ledgerAfterRetry.rows[0].count).toBe(1);
    await cleanup.close();
  } finally {
    redis.disconnect();
    await storage.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('a concurrently committed legal hold wins over project tabular deletion admission', async ({
  services,
}) => {
  const world = await boot(services);
  try {
    const scenario = await world.scenario();
    const created = await world.api(
      scenario.owner,
      'POST',
      '/api/tabular-reviews',
      { name: 'Legal hold race review', matterId: scenario.projectId },
    );
    expect(created.status).toBe(201);
    const reviewId = created.json.id as string;
    const blocker = await openBackendClient(services.migratorUrl);
    const holder = await openBackendClient(services.appUrl);
    const deleter = await openBackendClient(services.appUrl);
    try {
      await blocker.query('BEGIN');
      await blocker.query(
        'SELECT id FROM app.tabular_reviews WHERE org_id=$1 AND id=$2 FOR UPDATE',
        [scenario.team.id, reviewId],
      );
      await holder.query('BEGIN');
      await holder.query(
        'SELECT set_config($1,$2,true),set_config($3,$4,true)',
        ['app.org_id', scenario.team.id, 'app.user_id', scenario.owner.userId],
      );
      const holdQuery = holder.query<{ id: string }>(
        'SELECT ops.legal_hold_set($1,$2,$3,$4,$5) AS id',
        [
          scenario.team.id,
          scenario.owner.userId,
          'tabular_review',
          reviewId,
          'race',
        ],
      );
      await new Promise((resolve) => setTimeout(resolve, 150));
      await deleter.query('BEGIN');
      await deleter.query(
        'SELECT set_config($1,$2,true),set_config($3,$4,true)',
        ['app.org_id', scenario.team.id, 'app.user_id', scenario.owner.userId],
      );
      const deletionQuery = deleter.query(
        'SELECT ops.project_delete($1,$2,$3,$4,$5)',
        [
          scenario.team.id,
          scenario.owner.userId,
          scenario.projectId,
          1,
          services.queuePrefix,
        ],
      );
      const deletionAssertion = expect(deletionQuery).rejects.toMatchObject({
        code: 'LGLH1',
      });
      await new Promise((resolve) => setTimeout(resolve, 150));
      await blocker.query('COMMIT');
      const hold = await holdQuery;
      expect(hold.rows[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
      await holder.query('COMMIT');
      await deletionAssertion;
      await deleter.query('ROLLBACK').catch(() => undefined);
      const survivors = await world.pools.migrator.query(
        `SELECT
           (SELECT count(*)::int FROM app.tabular_reviews WHERE org_id=$1 AND id=$2) AS reviews,
           (SELECT count(*)::int FROM app.lifecycle_deletion_work WHERE org_id=$1 AND resource_type='tabular_review' AND resource_id=$2) AS work_count,
           (SELECT count(*)::int FROM ops.deletion_ledger WHERE org_id=$1 AND resource_type='tabular_review' AND resource_id=$2) AS ledger_count`,
        [scenario.team.id, reviewId],
      );
      expect(survivors.rows[0]).toEqual({
        reviews: 1,
        work_count: 0,
        ledger_count: 0,
      });
    } finally {
      for (const client of [blocker, holder, deleter]) {
        await client.query('ROLLBACK').catch(() => undefined);
        await client.end().catch(() => undefined);
      }
    }
  } finally {
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

async function runTabularCleanup(
  services: Parameters<typeof boot>[0],
  storage: { delete(key: string): Promise<void> },
  redis: { del(...keys: string[]): Promise<unknown> },
) {
  const { TabularLifecycleCleanupService } =
    await import('../../src/modules/lifecycle/tabular-lifecycle-cleanup.service.js');
  const cleanup = new TabularLifecycleCleanupService(
    services.appUrl,
    storage as never,
    redis as never,
  );
  try {
    await cleanup.processDue();
  } finally {
    await cleanup.close();
  }
}

test('document deletion converges dependent tabular review artifacts', async ({
  services,
}) => {
  const world = await boot(services);
  const { S3Storage } =
    await import('../../src/infrastructure/storage/s3-storage.js');
  const { Redis } = await import('ioredis');
  const storage = new S3Storage({
    endpoint: services.s3.endpoint,
    bucket: services.s3.bucket,
    region: 'us-east-1',
    credentials: services.s3.credentials,
    healthTimeoutMs: 2000,
  });
  const redis = new Redis(services.valkey.streamsUrl, {
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await world.scenario();
    const created = await world.api(
      scenario.owner,
      'POST',
      '/api/tabular-reviews',
      {
        name: 'Document lifecycle review',
        matterId: scenario.projectId,
      },
    );
    expect(created.status).toBe(201);
    const reviewId = created.json.id as string;
    const version = await world.seedDocumentVersion({
      orgId: scenario.team.id,
      projectId: scenario.projectId,
      uploader: scenario.owner,
      displayName: 'document-lifecycle.pdf',
    });
    const row = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/rows`,
      { documentVersionId: version.versionId, position: 0 },
    );
    expect(row.status).toBe(201);
    const exportId = randomUUID();
    const objectKey = `active/${scenario.team.id}/tabular-exports/${reviewId}/${exportId}`;
    await storage.put(objectKey, new Uint8Array([5, 6, 7]));
    await world.pools.migrator.query(
      `INSERT INTO app.tabular_exports
        (org_id,review_id,id,status,requested_by_user_id,object_key,expires_at,completed_at)
       VALUES ($1,$2,$3,'ready',$4,$5,clock_timestamp()+interval '1 day',clock_timestamp())`,
      [scenario.team.id, reviewId, exportId, scenario.owner.userId, objectKey],
    );
    const streamKey = `${services.queuePrefix}:tabular-review:${reviewId}:events`;
    await redis.xadd(streamKey, '*', 'event', 'snapshot');

    const deleted = await world.api(
      scenario.owner,
      'DELETE',
      `/api/projects/${scenario.projectId}/documents/${version.documentId}`,
    );
    expect(deleted.status).toBe(204);
    const relational = await world.pools.migrator.query(
      `SELECT
        (SELECT count(*)::int FROM app.tabular_reviews WHERE org_id=$1 AND id=$2) AS reviews,
        (SELECT count(*)::int FROM app.tabular_exports WHERE org_id=$1 AND review_id=$2) AS exports`,
      [scenario.team.id, reviewId],
    );
    expect(relational.rows[0]).toEqual({ reviews: 0, exports: 0 });
    const work = await world.pools.migrator.query(
      `SELECT basis,object_keys,stream_keys FROM app.lifecycle_deletion_work
       WHERE org_id=$1 AND resource_type='tabular_review' AND resource_id=$2`,
      [scenario.team.id, reviewId],
    );
    expect(work.rows).toHaveLength(1);
    expect(work.rows[0].basis).toBe('document_delete');
    expect(work.rows[0].object_keys).toEqual([objectKey]);
    expect(work.rows[0].stream_keys).toEqual([streamKey]);

    const { DocumentReconcileService } =
      await import('../../src/modules/documents/document-reconcile.service.js');
    const reconcile = new DocumentReconcileService(
      database,
      storage,
      { graceMs: 1, leaseMs: 1 },
      services.appUrl,
      services.valkey.streamsUrl,
    );
    try {
      const counts = await reconcile.reconcile(new Date());
      expect(counts.tabularLifecycle).toBe(1);
    } finally {
      await reconcile.close();
    }
    expect(await storage.head(objectKey)).toBeNull();
    expect(await redis.exists(streamKey)).toBe(0);
  } finally {
    redis.disconnect();
    await database.close();
    await storage.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('matter deletion captures tabular export objects and stream keys before cascade', async ({
  services,
}) => {
  const world = await boot(services);
  const { S3Storage } =
    await import('../../src/infrastructure/storage/s3-storage.js');
  const { Redis } = await import('ioredis');
  const storage = new S3Storage({
    endpoint: services.s3.endpoint,
    bucket: services.s3.bucket,
    region: 'us-east-1',
    credentials: services.s3.credentials,
    healthTimeoutMs: 2000,
  });
  const redis = new Redis(services.valkey.streamsUrl, {
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  try {
    const scenario = await world.scenario();
    const created = await world.api(
      scenario.owner,
      'POST',
      '/api/tabular-reviews',
      {
        name: 'Matter lifecycle review',
        matterId: scenario.projectId,
      },
    );
    expect(created.status).toBe(201);
    const reviewId = created.json.id as string;
    const exportId = randomUUID();
    const objectKey = `active/${scenario.team.id}/tabular-exports/${reviewId}/${exportId}`;
    await storage.put(objectKey, new Uint8Array([8, 9]));
    await world.pools.migrator.query(
      `INSERT INTO app.tabular_exports
        (org_id,review_id,id,status,requested_by_user_id,object_key,expires_at,completed_at)
       VALUES ($1,$2,$3,'ready',$4,$5,clock_timestamp()+interval '1 day',clock_timestamp())`,
      [scenario.team.id, reviewId, exportId, scenario.owner.userId, objectKey],
    );
    const streamKey = `${services.queuePrefix}:tabular-review:${reviewId}:events`;
    await redis.xadd(streamKey, '*', 'event', 'snapshot');

    const deleted = await world.api(
      scenario.owner,
      'DELETE',
      `/api/projects/${scenario.projectId}`,
      { chatCount: 0 },
    );
    expect(deleted.status).toBe(204);
    const relational = await world.pools.migrator.query(
      `SELECT
        (SELECT count(*)::int FROM app.tabular_reviews WHERE org_id=$1 AND id=$2) AS reviews,
        (SELECT count(*)::int FROM app.tabular_exports WHERE org_id=$1 AND review_id=$2) AS exports`,
      [scenario.team.id, reviewId],
    );
    expect(relational.rows[0]).toEqual({ reviews: 0, exports: 0 });
    const work = await world.pools.migrator.query(
      `SELECT basis,object_keys,stream_keys FROM app.lifecycle_deletion_work
       WHERE org_id=$1 AND resource_type='tabular_review' AND resource_id=$2`,
      [scenario.team.id, reviewId],
    );
    expect(work.rows).toHaveLength(1);
    expect(work.rows[0].basis).toBe('project_cascade');
    expect(work.rows[0].object_keys).toEqual([objectKey]);
    expect(work.rows[0].stream_keys).toEqual([streamKey]);

    await runTabularCleanup(services, storage, redis);
    expect(await storage.head(objectKey)).toBeNull();
    expect(await redis.exists(streamKey)).toBe(0);
  } finally {
    redis.disconnect();
    await storage.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('retention sweep holds then converges eligible tabular reviews', async ({
  services,
}) => {
  const world = await boot(services);
  const { S3Storage } =
    await import('../../src/infrastructure/storage/s3-storage.js');
  const { Redis } = await import('ioredis');
  const storage = new S3Storage({
    endpoint: services.s3.endpoint,
    bucket: services.s3.bucket,
    region: 'us-east-1',
    credentials: services.s3.credentials,
    healthTimeoutMs: 2000,
  });
  const redis = new Redis(services.valkey.streamsUrl, {
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  try {
    const scenario = await world.scenario();
    const created = await world.api(
      scenario.owner,
      'POST',
      '/api/tabular-reviews',
      {
        name: 'Retention lifecycle review',
        matterId: scenario.projectId,
      },
    );
    expect(created.status).toBe(201);
    const reviewId = created.json.id as string;
    const version = await world.seedDocumentVersion({
      orgId: scenario.team.id,
      projectId: scenario.projectId,
      uploader: scenario.owner,
      displayName: 'retention-activity.pdf',
    });
    const row = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/rows`,
      { documentVersionId: version.versionId, position: 0 },
    );
    expect(row.status).toBe(201);
    const column = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/columns`,
      {
        position: 0,
        label: 'Activity',
        question: 'What changed most recently?',
        outputType: 'text',
      },
    );
    expect(column.status).toBe(201);
    const exportId = randomUUID();
    const objectKey = `active/${scenario.team.id}/tabular-exports/${reviewId}/${exportId}`;
    await storage.put(objectKey, new Uint8Array([10, 11]));
    await world.pools.migrator.query(
      `INSERT INTO app.tabular_exports
        (org_id,review_id,id,status,requested_by_user_id,object_key,expires_at,completed_at)
       VALUES ($1,$2,$3,'ready',$4,$5,clock_timestamp()+interval '1 day',clock_timestamp())`,
      [scenario.team.id, reviewId, exportId, scenario.owner.userId, objectKey],
    );
    const streamKey = `${services.queuePrefix}:tabular-review:${reviewId}:events`;
    await redis.xadd(streamKey, '*', 'event', 'snapshot');
    await world.pools.migrator.query(
      `INSERT INTO app.organization_retention_policies
        (org_id,ai_results_retention_days) VALUES ($1,30)`,
      [scenario.team.id],
    );
    await world.pools.migrator.query(
      `UPDATE app.tabular_reviews SET updated_at=$3,created_at=$3
       WHERE org_id=$1 AND id=$2`,
      [scenario.team.id, reviewId, new Date(Date.now() - 31 * 86_400_000)],
    );

    const now = new Date();
    await world.pools.migrator.query(
      'SELECT ops.retention_sweep_org($1,$2,$3,100)',
      [scenario.team.id, now, services.queuePrefix],
    );
    const activeWarning = await world.pools.migrator.query(
      `SELECT count(*)::int AS count FROM app.retention_warning_items
       WHERE org_id=$1 AND resource_type='tabular_review' AND resource_id=$2`,
      [scenario.team.id, reviewId],
    );
    expect(activeWarning.rows[0]?.count).toBe(0);
    for (const table of ['rows', 'columns', 'cells'] as const)
      await world.pools.migrator.query(
        `UPDATE app.tabular_${table} SET updated_at=$3 WHERE org_id=$1 AND review_id=$2`,
        [scenario.team.id, reviewId, new Date(Date.now() - 31 * 86_400_000)],
      );
    await world.pools.migrator.query(
      'SELECT ops.retention_sweep_org($1,$2,$3,100)',
      [scenario.team.id, now, services.queuePrefix],
    );
    const warning = await world.pools.migrator.query(
      `SELECT id,status FROM app.retention_warning_items
       WHERE org_id=$1 AND resource_type='tabular_review' AND resource_id=$2`,
      [scenario.team.id, reviewId],
    );
    expect(warning.rows).toHaveLength(1);
    expect(warning.rows[0].status).toBe('pending');

    const hold = await world.api(
      scenario.owner,
      'POST',
      `/api/organizations/${scenario.team.id}/legal-holds`,
      { resourceType: 'tabular_review', resourceId: reviewId },
    );
    expect(hold.status).toBe(201);
    const executionTime = new Date(now.getTime() + 8 * 86_400_000);
    await world.pools.migrator.query(
      'SELECT ops.retention_sweep_org($1,$2,$3,100)',
      [scenario.team.id, executionTime, services.queuePrefix],
    );
    const held = await world.pools.migrator.query(
      `SELECT status,held_legal_hold_id FROM app.retention_warning_items
       WHERE org_id=$1 AND resource_type='tabular_review' AND resource_id=$2`,
      [scenario.team.id, reviewId],
    );
    expect(held.rows[0].status).toBe('held');
    expect(held.rows[0].held_legal_hold_id).toBe(hold.json.id);
    expect(await storage.head(objectKey)).not.toBeNull();

    await world.api(
      scenario.owner,
      'DELETE',
      `/api/organizations/${scenario.team.id}/legal-holds/${hold.json.id}`,
    );
    await world.pools.migrator.query(
      'SELECT ops.retention_sweep_org($1,$2,$3,100)',
      [scenario.team.id, executionTime, services.queuePrefix],
    );
    const relational = await world.pools.migrator.query(
      `SELECT
        (SELECT count(*)::int FROM app.tabular_reviews WHERE org_id=$1 AND id=$2) AS reviews,
        (SELECT count(*)::int FROM app.tabular_exports WHERE org_id=$1 AND review_id=$2) AS exports`,
      [scenario.team.id, reviewId],
    );
    expect(relational.rows[0]).toEqual({ reviews: 0, exports: 0 });
    const work = await world.pools.migrator.query(
      `SELECT basis,object_keys,stream_keys FROM app.lifecycle_deletion_work
       WHERE org_id=$1 AND resource_type='tabular_review' AND resource_id=$2`,
      [scenario.team.id, reviewId],
    );
    expect(work.rows).toHaveLength(1);
    expect(work.rows[0].basis).toBe('ai_results_retention');
    expect(work.rows[0].object_keys).toEqual([objectKey]);
    expect(work.rows[0].stream_keys).toEqual([streamKey]);

    await runTabularCleanup(services, storage, redis);
    expect(await storage.head(objectKey)).toBeNull();
    expect(await redis.exists(streamKey)).toBe(0);
  } finally {
    redis.disconnect();
    await storage.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('organization deletion initializes and finishes tabular lifecycle convergence', async ({
  services,
}) => {
  const world = await boot(services);
  const { S3Storage } =
    await import('../../src/infrastructure/storage/s3-storage.js');
  const { Redis } = await import('ioredis');
  const storage = new S3Storage({
    endpoint: services.s3.endpoint,
    bucket: services.s3.bucket,
    region: 'us-east-1',
    credentials: services.s3.credentials,
    healthTimeoutMs: 2000,
  });
  const redis = new Redis(services.valkey.streamsUrl, {
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  try {
    const scenario = await world.scenario();
    const created = await world.api(
      scenario.owner,
      'POST',
      '/api/tabular-reviews',
      {
        name: 'Organization lifecycle review',
        matterId: scenario.projectId,
      },
    );
    expect(created.status).toBe(201);
    const reviewId = created.json.id as string;
    const exportId = randomUUID();
    const objectKey = `active/${scenario.team.id}/tabular-exports/${reviewId}/${exportId}`;
    await storage.put(objectKey, new Uint8Array([12]));
    await world.pools.migrator.query(
      `INSERT INTO app.tabular_exports
        (org_id,review_id,id,status,requested_by_user_id,object_key,expires_at,completed_at)
       VALUES ($1,$2,$3,'ready',$4,$5,clock_timestamp()+interval '1 day',clock_timestamp())`,
      [scenario.team.id, reviewId, exportId, scenario.owner.userId, objectKey],
    );
    const streamKey = `${services.queuePrefix}:tabular-review:${reviewId}:events`;
    await redis.xadd(streamKey, '*', 'event', 'snapshot');

    const now = new Date();
    await world.pools.migrator.query(
      'SELECT ops.organization_deletion_initialize($1,$2,$3,$4)',
      [scenario.team.id, scenario.owner.userId, now, services.queuePrefix],
    );
    const work = await world.pools.migrator.query(
      `SELECT status,basis,object_keys,stream_keys FROM app.lifecycle_deletion_work
       WHERE org_id=$1 AND resource_type='tabular_review' AND resource_id=$2`,
      [scenario.team.id, reviewId],
    );
    expect(work.rows).toHaveLength(1);
    expect(work.rows[0].basis).toBe('organization_delete');
    expect(work.rows[0].object_keys).toEqual([objectKey]);
    expect(work.rows[0].stream_keys).toEqual([streamKey]);
    const initializedRelational = await world.pools.migrator.query(
      `SELECT count(*)::int AS count FROM app.tabular_reviews
       WHERE org_id=$1 AND id=$2`,
      [scenario.team.id, reviewId],
    );
    expect(initializedRelational.rows[0].count).toBe(0);
    const blocked = await world.pools.migrator.query(
      'SELECT ops.organization_deletion_cleanup($1) AS ready',
      [scenario.team.id],
    );
    expect(blocked.rows[0].ready).toBe(false);

    await runTabularCleanup(services, storage, redis);
    expect(await storage.head(objectKey)).toBeNull();
    expect(await redis.exists(streamKey)).toBe(0);
    const finished = await world.pools.migrator.query(
      'SELECT ops.organization_deletion_cleanup($1) AS ready',
      [scenario.team.id],
    );
    expect(finished.rows[0].ready).toBe(true);
    const remaining = await world.pools.migrator.query(
      `SELECT
        (SELECT count(*)::int FROM app.tabular_reviews WHERE org_id=$1) AS reviews,
        (SELECT count(*)::int FROM app.lifecycle_deletion_work WHERE org_id=$1 AND resource_type='tabular_review') AS work`,
      [scenario.team.id],
    );
    expect(remaining.rows[0]).toEqual({ reviews: 0, work: 0 });
  } finally {
    redis.disconnect();
    await storage.close();
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('account deletion converges reviews in the personal organization lane', async ({
  services,
}) => {
  const world = await boot(services);
  const { Redis } = await import('ioredis');
  const redis = new Redis(services.valkey.streamsUrl, {
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const actor = await world.signIn('Personal review owner');
    const personal = await world.pools.migrator.query<{
      id: string;
      role: string;
    }>(
      `SELECT o.id,m.role FROM auth.organization o
       JOIN auth.member m ON m.organization_id=o.id AND m.user_id=o.personal_owner_id
       WHERE o.personal_owner_id=$1`,
      [actor.userId],
    );
    expect(personal.rows).toHaveLength(1);
    const orgId = personal.rows[0]!.id;
    const reviewId = randomUUID();
    const exportId = randomUUID();
    const objectKey = `active/${orgId}/tabular-exports/${reviewId}/${exportId}`;
    const streamKey = `${services.queuePrefix}:tabular-review:${reviewId}:events`;
    await world.pools.migrator.query(
      `INSERT INTO app.tabular_reviews(org_id,id,matter_id,created_by_user_id,name)
       VALUES($1,$2,NULL,$3,'Personal account review')`,
      [orgId, reviewId, actor.userId],
    );
    await world.pools.migrator.query(
      `INSERT INTO app.tabular_exports
        (org_id,review_id,id,status,requested_by_user_id,object_key,expires_at,completed_at)
       VALUES($1,$2,$3,'ready',$4,$5,clock_timestamp()+interval '1 day',clock_timestamp())`,
      [orgId, reviewId, exportId, actor.userId, objectKey],
    );
    await redis.xadd(streamKey, '*', 'event', 'snapshot');

    const { AccountDeletionService } =
      await import('../../src/modules/lifecycle/account-deletion.service.js');
    const service = new AccountDeletionService(database, services.queuePrefix);
    const requested = await service.delete(
      { orgId, userId: actor.userId, role: personal.rows[0]!.role },
      { confirmIrreversible: true },
    );
    expect(requested.status).toBe('queued');
    await expect(
      service.processNext(new Date('2026-12-20T12:00:00.000Z')),
    ).resolves.toBe(true);
    const work = await world.pools.migrator.query(
      `SELECT basis,object_keys,stream_keys FROM app.lifecycle_deletion_work
       WHERE org_id=$1 AND resource_type='tabular_review' AND resource_id=$2`,
      [orgId, reviewId],
    );
    expect(work.rows).toHaveLength(1);
    expect(work.rows[0].basis).toBe('organization_delete');
    expect(work.rows[0].object_keys).toEqual([objectKey]);
    expect(work.rows[0].stream_keys).toEqual([streamKey]);
    const intermediate = await world.pools.migrator.query(
      `SELECT
        (SELECT count(*)::int FROM app.tabular_reviews WHERE org_id=$1 AND id=$2) AS reviews,
        (SELECT count(*)::int FROM app.tabular_exports WHERE org_id=$1 AND review_id=$2) AS exports`,
      [orgId, reviewId],
    );
    expect(intermediate.rows[0]).toEqual({ reviews: 0, exports: 0 });
    const { TabularLifecycleCleanupService } =
      await import('../../src/modules/lifecycle/tabular-lifecycle-cleanup.service.js');
    const cleanup = new TabularLifecycleCleanupService(
      services.appUrl,
      { delete: async () => undefined },
      redis,
    );
    try {
      expect(await cleanup.processDue()).toBe(1);
    } finally {
      await cleanup.close();
    }
    await expect(
      service.processNext(new Date('2026-12-20T12:01:00.000Z')),
    ).resolves.toBe(true);
    const remaining = await world.pools.migrator.query(
      `SELECT
        (SELECT count(*)::int FROM app.tabular_reviews WHERE org_id=$1 AND id=$2) AS reviews,
        (SELECT count(*)::int FROM app.tabular_exports WHERE org_id=$1 AND review_id=$2) AS exports`,
      [orgId, reviewId],
    );
    expect(remaining.rows[0]).toEqual({ reviews: 0, exports: 0 });
  } finally {
    redis.disconnect();
    await database.close().catch(() => undefined);
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);

test('review chat creation binds the tabular profile and shared review readers open it read-only', async ({
  services,
}) => {
  const world = await boot(services);
  try {
    const scenario = await world.scenario();
    const review = await world.api(
      scenario.owner,
      'POST',
      '/api/tabular-reviews',
      {
        name: 'Standalone chat binding review',
        matterId: null,
      },
    );
    expect(review.status).toBe(201);
    const reviewId = review.json.id as string;
    const share = await world.api(
      scenario.owner,
      'POST',
      `/api/tabular-reviews/${reviewId}/shares`,
      { userId: scenario.viewer.userId, role: 'viewer' },
    );
    expect(share.status).toBe(201);

    const input = {
      chatId: randomUUID(),
      userMessageId: randomUUID(),
      requestId: randomUUID(),
      text: 'Which rows need attention?',
      effort: 'high',
      tabularReviewId: reviewId,
    };
    const created = await world.api(
      scenario.owner,
      'POST',
      '/api/chats',
      input,
    );
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({ chatId: input.chatId });

    const binding = await world.pools.migrator.query<{
      review_id: string;
      chat_id: string;
      profile_id: string;
      project_id: string | null;
    }>(
      `SELECT rc.review_id,rc.chat_id,r.profile_id,c.project_id
       FROM app.tabular_review_chats rc
       JOIN app.chats c ON c.org_id=rc.org_id AND c.id=rc.chat_id
       JOIN app.ai_runs r ON r.org_id=rc.org_id AND r.id=$2
       WHERE rc.org_id=$1 AND rc.chat_id=$3`,
      [scenario.team.id, created.json.runId, input.chatId],
    );
    expect(binding.rows).toHaveLength(1);
    expect(binding.rows[0]).toMatchObject({
      review_id: reviewId,
      chat_id: input.chatId,
      profile_id: 'tabular-chat',
      project_id: null,
    });

    const discovery = await world.api(
      scenario.owner,
      'GET',
      `/api/tabular-reviews/${reviewId}/chat`,
    );
    expect(discovery.status).toBe(200);
    expect(discovery.json).toEqual({ chatId: input.chatId, access: 'owner' });

    const viewerTree = await world.api(
      scenario.viewer,
      'GET',
      `/api/chats/${input.chatId}`,
    );
    expect(viewerTree.status).toBe(200);
    expect(viewerTree.json.access).toBe('reader');
    const viewerDiscovery = await world.api(
      scenario.viewer,
      'GET',
      `/api/tabular-reviews/${reviewId}/chat`,
    );
    expect(viewerDiscovery.status).toBe(200);
    expect(viewerDiscovery.json).toEqual({
      chatId: input.chatId,
      access: 'reader',
    });

    const viewerCreate = await world.api(
      scenario.viewer,
      'POST',
      '/api/chats',
      {
        ...input,
        chatId: randomUUID(),
        userMessageId: randomUUID(),
        requestId: randomUUID(),
      },
    );
    expect(viewerCreate.status).toBe(403);
  } finally {
    await world.app.close();
    await world.pools.close();
  }
}, 120_000);
