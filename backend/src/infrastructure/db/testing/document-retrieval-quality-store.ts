import { randomBytes, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { cloneDatabase, dropDatabase, roleUrl } from './provision.js';
import { createPlatformPools } from './platform-console-fixture.js';
import {
  createProjectScenario,
  type ProjectScenario,
} from './project-fixture.js';
import {
  beginSession,
  endSession,
  requireSession,
  type TenantSession,
} from '../tenant-session.js';
import type { TenantContext } from '../authorization-predicate.js';

export interface RetrievalQualitySeedChunk {
  readonly key: string;
  readonly language: 'eng' | 'ind';
  readonly text: string;
}

export interface RetrievalQualityStoreSeed {
  readonly scenario: ProjectScenario;
  readonly keyByVersionId: ReadonlyMap<string, string>;
  readonly chunkCount: number;
}

export interface RetrievalQualityMatchRef {
  readonly documentVersionId: string;
  readonly chunkIndex: number;
}

export interface RetrievalQualityStore {
  readonly scenario: ProjectScenario;
  seedCorpus(
    chunks: readonly RetrievalQualitySeedChunk[],
  ): Promise<RetrievalQualityStoreSeed>;
  reindexCorpusAsStockEnglish(): Promise<void>;
  withTenant<T>(
    ctx: TenantContext,
    fn: (session: TenantSession) => Promise<T>,
  ): Promise<T>;
  searchStockEnglish(
    session: TenantSession,
    input: {
      readonly query: string;
      readonly matterId: string;
      readonly limit: number;
      readonly trigramActive: boolean;
      readonly trigramFloor: number;
    },
  ): Promise<readonly RetrievalQualityMatchRef[]>;
  searchCompiledTsquery(
    session: TenantSession,
    input: {
      readonly indonesian: {
        readonly sql: string;
        readonly params: readonly string[];
      };
      readonly english: {
        readonly sql: string;
        readonly params: readonly string[];
      };
      readonly query: string;
      readonly matterId: string;
      readonly limit: number;
      readonly trigramActive: boolean;
      readonly trigramFloor: number;
    },
  ): Promise<readonly RetrievalQualityMatchRef[]>;
  close(): Promise<void>;
}

/** Database-owned test fixture for the F8 quality benchmark. The evaluation
 * layer orchestrates the production service from outside; all pg access,
 * corpus seeding, schema mutation, and controlled counterfactual SQL stay in
 * this database-owner module. */
export async function openRetrievalQualityStore(options: {
  readonly postgresUrl: string;
}): Promise<RetrievalQualityStore> {
  const base = new URL(options.postgresUrl);
  const password = decodeURIComponent(base.password);
  const template = base.pathname.slice(1);
  if (!/^lexon_test_[a-f0-9]+$/.test(template) || !password)
    throw new Error('Invalid retrieval quality infrastructure descriptor');
  const adminUrl = new URL(options.postgresUrl);
  adminUrl.pathname = '/postgres';
  const postgresAdminUrl = adminUrl.toString();
  const databaseName = `lexon_test_${randomBytes(8).toString('hex')}`;
  let cloned = false;
  let pools: ReturnType<typeof createPlatformPools> | undefined;
  try {
    await cloneDatabase(postgresAdminUrl, template, databaseName);
    cloned = true;
    pools = createPlatformPools({
      appUrl: roleUrl(postgresAdminUrl, 'lexon_app', password, databaseName),
      authUrl: roleUrl(postgresAdminUrl, 'lexon_auth', password, databaseName),
      migratorUrl: roleUrl(
        postgresAdminUrl,
        'lexon_migrator',
        password,
        databaseName,
      ),
    });
    const scenario = await createProjectScenario(pools);

    async function inAppTransaction<T>(
      ctx: TenantContext,
      fn: (client: PoolClient, session: TenantSession) => Promise<T>,
    ): Promise<T> {
      const client = await pools!.app.connect();
      let session: TenantSession | undefined;
      try {
        await client.query('BEGIN');
        await client.query(
          "SELECT set_config('app.org_id',$1,true), set_config('app.user_id',$2,true)",
          [ctx.orgId, ctx.userId ?? ''],
        );
        session = beginSession(client, ctx, pools!.app);
        return await fn(client, session);
      } finally {
        if (session) endSession(session);
        await client.query('ROLLBACK').catch(() => undefined);
        client.release();
      }
    }

    return {
      scenario,
      async seedCorpus(chunks) {
        const keyByVersionId = new Map<string, string>();
        const client = await pools!.migrator.connect();
        try {
          await client.query('BEGIN');
          for (const chunk of chunks) {
            const documentId = randomUUID();
            const versionId = randomUUID();
            keyByVersionId.set(versionId, chunk.key);
            await client.query(
              `INSERT INTO app.documents
                 (org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
               VALUES ($1,$2,$3,$4,$5,1)`,
              [
                scenario.orgId,
                documentId,
                scenario.projectId,
                scenario.users.owner,
                `f8-retrieval-${chunk.key}`,
              ],
            );
            await client.query(
              `INSERT INTO app.document_versions
                 (org_id,id,document_id,version_number,original_file_name,media_type,
                  size_bytes,sha256,object_key,status,language,created_by_user_id)
               VALUES ($1,$2,$3,1,$4,'application/pdf',$5,
                 decode(repeat('ab',32),'hex'),$6,'ready',$7,$8)`,
              [
                scenario.orgId,
                versionId,
                documentId,
                `f8-retrieval-${chunk.key}.txt`,
                Buffer.byteLength(chunk.text, 'utf8'),
                `f8-retrieval/${versionId}`,
                chunk.language,
                scenario.users.owner,
              ],
            );
            const config =
              chunk.language === 'ind' ? 'lexon_indonesian' : 'english';
            await client.query(
              'UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2',
              [scenario.orgId, documentId, versionId],
            );
            await client.query(
              `INSERT INTO app.document_chunks
                 (org_id,document_version_id,chunk_index,text,search_config,search_vector,anchor,page_no)
               VALUES ($1,$2,0,$3,$4,
                 to_tsvector(
                   CASE WHEN $4='lexon_indonesian'
                     THEN 'app.lexon_indonesian'::regconfig
                     ELSE 'pg_catalog.english'::regconfig
                   END,$3),
                 $5::jsonb,1)`,
              [
                scenario.orgId,
                versionId,
                chunk.text,
                config,
                JSON.stringify({
                  key: chunk.key,
                  pageStart: 1,
                  pageEnd: 1,
                  synthetic: true,
                }),
              ],
            );
          }
          await client.query('ANALYZE app.document_chunks');
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK').catch(() => undefined);
          throw error;
        } finally {
          client.release();
        }
        return { scenario, keyByVersionId, chunkCount: chunks.length };
      },
      async reindexCorpusAsStockEnglish() {
        await pools!.migrator.query(
          `UPDATE app.document_chunks
             SET search_config='english',
                 search_vector=to_tsvector('pg_catalog.english'::regconfig,text)`,
        );
        await pools!.migrator.query('ANALYZE app.document_chunks');
      },
      async withTenant(ctx, fn) {
        return inAppTransaction(ctx, (_client, session) => fn(session));
      },
      async searchStockEnglish(session, input) {
        const { client } = requireSession(session);
        const result = await client.query<{
          result: { matches: RetrievalQualityMatchRef[] };
        }>(
          `SELECT ops.document_retrieval_search(
             websearch_to_tsquery('pg_catalog.english',$6),
             websearch_to_tsquery('pg_catalog.english',$6),
             $1,NULL,NULL,NULL,$2,$3,NULL,'matter',$4,$5,NULL
           ) AS result`,
          [
            input.query,
            input.limit,
            input.matterId,
            input.trigramActive,
            input.trigramFloor,
            input.query,
          ],
        );
        return (result.rows[0]?.result.matches ?? []).slice(0, input.limit);
      },
      async searchCompiledTsquery(session, input) {
        const { client } = requireSession(session);
        const rawIndex =
          input.indonesian.params.length + input.english.params.length + 1;
        const result = await client.query<{
          result: { matches: RetrievalQualityMatchRef[] };
        }>(
          `SELECT ops.document_retrieval_search(
             ${input.indonesian.sql},
             ${input.english.sql},
             $${rawIndex},NULL,NULL,NULL,$${rawIndex + 1},$${rawIndex + 2},
             NULL,'matter',$${rawIndex + 3},$${rawIndex + 4},NULL
           ) AS result`,
          [
            ...input.indonesian.params,
            ...input.english.params,
            input.query,
            input.limit,
            input.matterId,
            input.trigramActive,
            input.trigramFloor,
          ],
        );
        return (result.rows[0]?.result.matches ?? []).slice(0, input.limit);
      },
      async close() {
        await pools?.close();
        pools = undefined;
        if (cloned) {
          await dropDatabase(postgresAdminUrl, databaseName);
          cloned = false;
        }
      },
    };
  } catch (error) {
    await pools?.close().catch(() => undefined);
    if (cloned)
      await dropDatabase(postgresAdminUrl, databaseName).catch(() => undefined);
    throw error;
  }
}
