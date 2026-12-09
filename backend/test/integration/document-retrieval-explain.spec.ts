import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import {
  createPlatformPools,
  planIndexes,
  planNodes,
  type PlanNode,
} from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  createProjectScenario,
  withAppTenant,
  type ProjectScenario,
} from '../../src/infrastructure/db/testing/project-fixture.js';
import { buildAuthorizationPredicate } from '../../src/infrastructure/db/index.js';
import {
  buildDocumentRetrievalQuery,
  parseDocumentRetrievalInput,
  DOCUMENT_RETRIEVAL_TRIGRAM_FLOOR,
} from '../../src/modules/documents/retrieval/document-retrieval.service.js';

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
  for (let versionNumber = 0; versionNumber < 10; versionNumber += 1) {
    const inTenant = versionNumber < 8;
    const orgId = inTenant ? scenario.orgId : otherOrgId;
    const documentId = randomUUID();
    const versionId = randomUUID();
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
    await migrator.query(
      `INSERT INTO app.document_chunks
         (org_id,document_version_id,chunk_index,text,search_config,search_vector,anchor,page_no,ocr_low_confidence)
       WITH source AS (
         SELECT n,
           CASE WHEN n % 50 = 0
             THEN 'Dalam pasal 12 ayat 1 diatur pembayaran termin pekerjaan.'
             ELSE 'klausul filler ' || n || ' netral abcdef ghijkl'
           END AS body
         FROM generate_series(0,299) n
       )
       SELECT $1::uuid,$2::uuid,n,body,'lexon_indonesian',
         to_tsvector('app.lexon_indonesian'::regconfig,body),
         jsonb_build_object('versionId',$2::text,'chunkIndex',n),NULL,false
       FROM source`,
      [orgId, versionId],
    );
  }
  await migrator.query(
    'ANALYZE app.documents, app.document_versions, app.document_chunks',
  );
}

function sqlLiteral(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number' || typeof value === 'boolean')
    return String(value);
  return `'${String(value).replaceAll("'", "''")}'`;
}

test('A1: parameterized retrieval uses both document_chunks GIN indexes under RLS with enable_seqscan explicitly on', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    await seedPlannerCorpus(pools.migrator, scenario);
    const input = parseDocumentRetrievalInput({ query: 'pasal 12' });
    const authorization = buildAuthorizationPredicate({
      scope: 'document-retrieval',
      orgId: scenario.orgId,
      userId: scenario.users.viewer,
      excludeDeleted: true,
    });
    const built = buildDocumentRetrievalQuery(authorization, input);
    expect(built.sql).not.toContain(scenario.orgId);
    const evidence = await withAppTenant(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.viewer },
      async (client) => {
        await client.query('SET LOCAL enable_seqscan = on');
        const seqscan = await client.query('SHOW enable_seqscan');
        expect(seqscan.rows[0]).toEqual({ enable_seqscan: 'on' });
        await client.query(
          `SET LOCAL pg_trgm.word_similarity_threshold = ${DOCUMENT_RETRIEVAL_TRIGRAM_FLOOR}`,
        );
        const types = built.params.map((_, index) => {
          const parameter = index + 1;
          if ([1, 2, 5, 8, 9].includes(parameter)) return 'uuid';
          if (parameter === 3 || parameter >= 12) return 'text';
          if (parameter === 4) return 'numeric';
          if ([6, 7].includes(parameter)) return 'integer';
          if (parameter === 10) return 'boolean';
          if (parameter === 11) return 'double precision';
          throw new Error(`untyped parameter ${parameter}`);
        });
        await client.query(
          `PREPARE retrieval_a1_plan(${types.join(',')}) AS ${built.sql}`,
        );
        try {
          const result = await client.query(
            `EXPLAIN (ANALYZE, FORMAT JSON) EXECUTE retrieval_a1_plan(${built.params.map(sqlLiteral).join(',')})`,
          );
          const row = result.rows[0] as {
            'QUERY PLAN': { Plan: PlanNode; 'Execution Time': number }[];
          };
          return {
            plan: row['QUERY PLAN'][0]!.Plan,
            nodes: planNodes(row['QUERY PLAN'][0]!.Plan),
            indexes: planIndexes(row['QUERY PLAN'][0]!.Plan),
          };
        } finally {
          await client.query('DEALLOCATE retrieval_a1_plan');
        }
      },
    );
    expect(evidence.nodes.join('\n')).not.toMatch(
      /Seq Scan on document_chunks/,
    );
    const planEvidence = `indexes=${evidence.indexes.join(',')}\n${evidence.nodes.join('\n')}`;
    expect(evidence.indexes, planEvidence).toContain('document_chunks_search');
    expect(evidence.indexes, planEvidence).toContain('document_chunks_trgm');
  } finally {
    await pools.close();
  }
});
