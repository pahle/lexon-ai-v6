import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import {
  createPlatformPools,
  explainFunctionBody,
  planIndexes,
  planNodes,
  type PlanNode,
} from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  createProjectScenario,
  withAppTenant,
  type ProjectScenario,
} from '../../src/infrastructure/db/testing/project-fixture.js';

const TARGET_QUERY = 'pasal 123xyz';
const TARGET_TEXT = 'pasal 123xyz ayat 1 diatur pembayaran termin pekerjaan.';

/** A1 scale corpus: 200k chunks over ten versions, eight inside the caller's
 * tenant/matter and two outside it. The corpus has to be large enough that the
 * planner's choice is meaningful with enable_seqscan left on; tiny fixture
 * tables honestly prefer sequential scans even when indexes are usable. */
async function seedPlannerCorpus(
  migrator: ReturnType<typeof createPlatformPools>['migrator'],
  scenario: ProjectScenario,
): Promise<void> {
  const otherOrgId = randomUUID();
  await migrator.query(
    `WITH org AS (
       INSERT INTO auth.organization(id,name,slug,created_at,kind,state)
       VALUES ($1,'Planner other org',$2,now(),'team','active')
       RETURNING id
     )
     INSERT INTO auth.member(organization_id,user_id,role,created_at)
     SELECT id,$3,'owner',now() FROM org`,
    [
      otherOrgId,
      `planner-other-${otherOrgId.slice(0, 8)}`,
      scenario.users.owner,
    ],
  );
  const orgIds: string[] = [];
  const versionIds: string[] = [];
  for (let versionNumber = 0; versionNumber < 10; versionNumber += 1) {
    const inTenant = versionNumber < 8;
    const orgId = inTenant ? scenario.orgId : otherOrgId;
    const documentId = randomUUID();
    const versionId = randomUUID();
    orgIds.push(orgId);
    versionIds.push(versionId);
    await migrator.query(
      `INSERT INTO app.documents
         (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
          uploaded_by_user_id,display_name,version_count)
       VALUES ($1,$2,$3,$4,$5,NULL,$6,$7,1)`,
      [
        orgId,
        documentId,
        inTenant ? scenario.projectId : null,
        inTenant ? null : 'firm',
        inTenant ? null : 'files',
        scenario.users.owner,
        `planner-${versionNumber}.pdf`,
      ],
    );
    await migrator.query(
      `INSERT INTO app.document_versions
         (org_id,id,document_id,version_number,original_file_name,media_type,
          size_bytes,sha256,object_key,status,created_by_user_id,language,ocr_state)
       VALUES ($1,$2,$3,1,'planner.pdf','application/pdf',1024,
         decode(repeat('ab',32),'hex'),$4,'ready',$5,'ind','not_needed')`,
      [
        orgId,
        versionId,
        documentId,
        `active/${versionId}`,
        scenario.users.owner,
      ],
    );
  }
  await migrator.query(
    `INSERT INTO app.document_chunks
       (org_id,document_version_id,chunk_index,text,search_config,search_vector,anchor,page_no,ocr_low_confidence)
     WITH versions AS (
       SELECT org_id,version_id,ordinality
       FROM unnest($1::uuid[],$2::uuid[]) WITH ORDINALITY
         AS input(org_id,version_id,ordinality)
     ), source AS (
       SELECT versions.*,n
       FROM versions CROSS JOIN generate_series(0,19999) n
     )
     SELECT org_id,version_id,n,
       CASE WHEN ordinality=1 AND n=0 THEN $3
            ELSE 'mass filler divergent neutral abcdef ghijkl ' || ordinality || '-' || n
       END,
       'lexon_indonesian',
       to_tsvector('app.lexon_indonesian'::regconfig,
         CASE WHEN ordinality=1 AND n=0 THEN $3
              ELSE 'mass filler divergent neutral abcdef ghijkl ' || ordinality || '-' || n
         END),
       jsonb_build_object('versionId',version_id::text,'chunkIndex',n),NULL,false
     FROM source`,
    [orgIds, versionIds, TARGET_TEXT],
  );
  await migrator.query(
    'ANALYZE app.documents, app.document_versions, app.document_chunks',
  );
}

test('A1: controlled retrieval naturally uses both document_chunks GIN indexes with enable_seqscan explicitly on', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    await seedPlannerCorpus(pools.migrator, scenario);

    // First prove the real production boundary executes as lexon_app. The
    // outer EXPLAIN of this call is necessarily opaque because PostgreSQL does
    // not inline SECURITY DEFINER functions (there is no place in the inlined
    // tree to effect the user switch), so the planner proof below uses the
    // exact catalog body executing as the same definer owner.
    await withAppTenant(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.viewer },
      async (client) => {
        const callSql = `SELECT ops.document_retrieval_search(
          websearch_to_tsquery('pg_catalog.english','${TARGET_QUERY}'),
          websearch_to_tsquery('app.lexon_indonesian','${TARGET_QUERY}'),
          '${TARGET_QUERY}',NULL,NULL,NULL,10,NULL,NULL,NULL,true,0.5
        ) AS result`;
        const outerExplain = await client.query<{
          'QUERY PLAN': { Plan: PlanNode }[];
        }>(`EXPLAIN (FORMAT JSON) ${callSql}`);
        expect(
          planNodes(outerExplain.rows[0]!['QUERY PLAN'][0]!.Plan),
          'the outer security-definer call is empirically opaque',
        ).toEqual(['Result']);
        const result = await client.query<{ result: { matches: unknown[] } }>(
          `SELECT ops.document_retrieval_search(
             websearch_to_tsquery('pg_catalog.english',$1),
             websearch_to_tsquery('app.lexon_indonesian',$1),
             $1,NULL,NULL,NULL,10,NULL,NULL,NULL,true,0.5
           ) AS result`,
          [TARGET_QUERY],
        );
        expect(result.rows[0]!.result.matches).toHaveLength(1);
      },
    );

    const evidence = await explainFunctionBody(
      pools.migrator,
      'document_retrieval_search',
      [
        `websearch_to_tsquery('pg_catalog.english','${TARGET_QUERY}')`,
        `websearch_to_tsquery('app.lexon_indonesian','${TARGET_QUERY}')`,
        `'${TARGET_QUERY}'`,
        'NULL',
        'NULL',
        'NULL',
        '10',
        'NULL',
        'NULL',
        'NULL',
        'true',
        '0.5',
      ],
      {
        schema: 'ops',
        planCache: 'generic',
        gucs: [
          `app.org_id = '${scenario.orgId}'`,
          `app.user_id = '${scenario.users.viewer}'`,
          'enable_seqscan = on',
          'pg_trgm.word_similarity_threshold = 0.5',
          'search_path = pg_catalog,app,ops,pg_temp',
        ],
        showGucs: ['enable_seqscan'],
      },
    );
    expect(evidence.shown.enable_seqscan).toBe('on');
    const nodes = planNodes(evidence.plan);
    const indexes = planIndexes(evidence.plan);
    const planEvidence = `indexes=${indexes.join(',')}\n${nodes.join('\n')}`;
    expect(nodes.join('\n'), planEvidence).not.toMatch(
      /Seq Scan on document_chunks/,
    );
    expect(indexes, planEvidence).toContain('document_chunks_search');
    expect(indexes, planEvidence).toContain('document_chunks_trgm');
  } finally {
    await pools.close();
  }
});
