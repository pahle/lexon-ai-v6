import { randomUUID } from 'node:crypto';
import {
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import type {
  TabularCell,
  TabularColumn,
  TabularOutputType,
  TabularRow,
  TabularRun,
  TabularRunEstimate,
  TabularShare,
  TabularTypedValue,
} from '@lexon/contracts';
import type { TabularEstimatorCell } from './tabular-review-estimator.js';

export interface ReviewRecord {
  id: string;
  matterId: string | null;
  createdByUserId: string;
  name: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewListRecord extends ReviewRecord {
  role: string;
  rowCount: number;
  columnCount: number;
  activeRunCount: number;
  staleOrErrorCellCount: number;
  doneCellCount: number;
  totalCellCount: number;
}

export interface DocumentVersionFacts {
  id: string;
  displayName: string;
  projectId: string | null;
}

type Stamp = Date | string;
type ReviewSqlRow = {
  id: string;
  matter_id: string | null;
  created_by_user_id: string;
  name: string;
  version: number;
  created_at: Stamp;
  updated_at: Stamp;
};
type ReviewListSqlRow = ReviewSqlRow & {
  role: string;
  row_count: string | number;
  column_count: string | number;
  active_run_count: string | number;
  stale_error_cell_count: string | number;
  done_cell_count: string | number;
  total_cell_count: string | number;
};
type ColumnSqlRow = {
  id: string;
  review_id: string;
  position: number;
  label: string;
  question: string;
  output_type: TabularOutputType;
  options: string[] | null;
  model_override: string | null;
  version: number;
};
type TabularRowSqlRow = {
  id: string;
  review_id: string;
  position: number;
  document_id: string;
  document_version_id: string;
  document_label: string;
  document_project_id: string | null;
  library_scope: 'personal' | 'firm' | null;
  library_kind: 'files' | 'templates' | null;
  version: number;
};
type CellSqlRow = {
  row_id: string;
  column_id: string;
  status: TabularCell['status'];
  value_json: TabularTypedValue | null;
  citations_json: TabularCell['citations'];
  verification_state: TabularCell['verificationState'];
  manually_edited: boolean;
  manual_note: string | null;
  version: number;
  updated_at: Stamp;
};

function stamp(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value;
}

function review(row: ReviewSqlRow): ReviewRecord {
  return {
    id: row.id,
    matterId: row.matter_id,
    createdByUserId: row.created_by_user_id,
    name: row.name,
    version: row.version,
    createdAt: stamp(row.created_at),
    updatedAt: stamp(row.updated_at),
  };
}

function listReview(row: ReviewListSqlRow): ReviewListRecord {
  return {
    ...review(row),
    role: row.role,
    rowCount: Number(row.row_count),
    columnCount: Number(row.column_count),
    activeRunCount: Number(row.active_run_count),
    staleOrErrorCellCount: Number(row.stale_error_cell_count),
    doneCellCount: Number(row.done_cell_count),
    totalCellCount: Number(row.total_cell_count),
  };
}

function column(row: ColumnSqlRow): TabularColumn {
  return {
    id: row.id,
    reviewId: row.review_id,
    position: row.position,
    label: row.label,
    question: row.question,
    outputType: row.output_type,
    options: row.options ?? null,
    modelOverride: row.model_override,
    version: row.version,
  };
}

function rowDto(row: TabularRowSqlRow): TabularRow {
  return {
    id: row.id,
    reviewId: row.review_id,
    position: row.position,
    documentId: row.document_id,
    documentVersionId: row.document_version_id,
    documentLabel: row.document_label,
    documentProjectId: row.document_project_id,
    libraryScope: row.library_scope,
    libraryKind: row.library_kind,
    version: row.version,
  };
}

function cell(row: CellSqlRow): TabularCell {
  return {
    rowId: row.row_id,
    columnId: row.column_id,
    status: row.status,
    value: row.value_json as TabularTypedValue | null,
    citations: row.citations_json ?? [],
    verificationState: row.verification_state,
    manuallyEdited: row.manually_edited,
    manualNote: row.manual_note,
    version: row.version,
    updatedAt: stamp(row.updated_at),
  };
}

export interface RunRecord {
  id: string;
  reviewId: string;
  status: TabularRun['status'];
  generation: number;
  targetCellCount: number;
  completedCellCount: number;
  errorCellCount: number;
  cancelledCellCount: number;
  startedAt: string | null;
  completedAt: string | null;
}

export interface EstimationRowRecord {
  id: string;
  documentVersionId: string;
  documentSizeBytes: number;
}

function runDto(row: {
  id: string;
  review_id: string;
  status: TabularRun['status'];
  generation: number;
  target_cell_count: number;
  completed_cell_count: number;
  error_cell_count: number;
  cancelled_cell_count: number;
  started_at: Date | string | null;
  completed_at: Date | string | null;
}): RunRecord {
  return {
    id: row.id,
    reviewId: row.review_id,
    status: row.status,
    generation: row.generation,
    targetCellCount: row.target_cell_count,
    completedCellCount: row.completed_cell_count,
    errorCellCount: row.error_cell_count,
    cancelledCellCount: row.cancelled_cell_count,
    startedAt: row.started_at ? stamp(row.started_at) : null,
    completedAt: row.completed_at ? stamp(row.completed_at) : null,
  };
}

export class TabularReviewRepository {
  async projectAccess(tx: TenantSession, matterId: string): Promise<string> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<{ access: string }>(
      'SELECT ops.lexon_project_access($1,$2,$3) AS access',
      [ctx.orgId, matterId, ctx.userId],
    );
    return result.rows[0]?.access ?? 'none';
  }

  async insertReview(
    tx: TenantSession,
    input: { name: string; matterId: string | null },
  ): Promise<ReviewRecord> {
    const { client, ctx } = requireSession(tx);
    const id = randomUUID();
    await client.query(
      `INSERT INTO app.tabular_reviews (org_id,id,matter_id,created_by_user_id,name)
       VALUES ($1,$2,$3,$4,$5)`,
      [ctx.orgId, id, input.matterId, ctx.userId, input.name],
    );
    const result = await client.query(
      `SELECT id,matter_id,created_by_user_id,name,version,created_at,updated_at
       FROM app.tabular_reviews WHERE org_id=$1 AND id=$2`,
      [ctx.orgId, id],
    );
    return review(result.rows[0]);
  }

  async listReviews(
    tx: TenantSession,
    input: {
      limit: number;
      cursor?: { updatedAt: string; id: string } | undefined;
      scope?: 'matter' | 'standalone' | undefined;
      matterId?: string | undefined;
      q?: string | undefined;
    },
  ): Promise<ReviewListRecord[]> {
    const { client, ctx } = requireSession(tx);
    const where = ['r.org_id=$1', 'r.deleted_at IS NULL'];
    const params: unknown[] = [ctx.orgId, ctx.userId];
    if (input.scope === 'matter') where.push('r.matter_id IS NOT NULL');
    if (input.scope === 'standalone') where.push('r.matter_id IS NULL');
    if (input.matterId) {
      params.push(input.matterId);
      where.push(`r.matter_id=$${params.length}`);
    }
    if (input.q) {
      params.push(`%${input.q.toLowerCase()}%`);
      where.push(`lower(r.name) LIKE $${params.length}`);
    }
    if (input.cursor) {
      params.push(input.cursor.updatedAt, input.cursor.id);
      where.push(
        `(r.updated_at,r.id) < ($${params.length - 1}::timestamptz,$${params.length}::uuid)`,
      );
    }
    params.push(input.limit);
    const result = await client.query(
      `SELECT r.id,r.matter_id,r.created_by_user_id,r.name,r.version,r.created_at,r.updated_at,
         ops.lexon_tabular_review_access(r.org_id,r.id,$2) AS role,
         (SELECT count(*) FROM app.tabular_rows tr WHERE tr.org_id=r.org_id AND tr.review_id=r.id) AS row_count,
         (SELECT count(*) FROM app.tabular_columns tc WHERE tc.org_id=r.org_id AND tc.review_id=r.id) AS column_count,
         (SELECT count(*) FROM app.tabular_runs run WHERE run.org_id=r.org_id AND run.review_id=r.id AND run.status IN ('queued','running')) AS active_run_count,
         (SELECT count(*) FROM app.tabular_cells c WHERE c.org_id=r.org_id AND c.review_id=r.id AND c.status IN ('stale','error')) AS stale_error_cell_count,
         (SELECT count(*) FROM app.tabular_cells c WHERE c.org_id=r.org_id AND c.review_id=r.id AND c.status='done') AS done_cell_count,
         (SELECT count(*) FROM app.tabular_cells c WHERE c.org_id=r.org_id AND c.review_id=r.id) AS total_cell_count
       FROM app.tabular_reviews r
       WHERE ${where.join(' AND ')}
       ORDER BY r.updated_at DESC,r.id DESC
       LIMIT $${params.length}`,
      params,
    );
    return result.rows.map(listReview);
  }

  async reviewById(
    tx: TenantSession,
    reviewId: string,
  ): Promise<ReviewRecord | null> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      `SELECT id,matter_id,created_by_user_id,name,version,created_at,updated_at
       FROM app.tabular_reviews WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`,
      [ctx.orgId, reviewId],
    );
    return result.rows[0] ? review(result.rows[0]) : null;
  }

  async lockReview(tx: TenantSession, reviewId: string): Promise<boolean> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      'SELECT 1 FROM app.tabular_reviews WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE',
      [ctx.orgId, reviewId],
    );
    return result.rows.length === 1;
  }

  async activeRunCount(tx: TenantSession, reviewId: string): Promise<number> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<{ count: string }>(
      `SELECT count(*) FROM app.tabular_runs
       WHERE org_id=$1 AND review_id=$2 AND status IN ('queued','running')`,
      [ctx.orgId, reviewId],
    );
    return Number(result.rows[0]!.count);
  }

  async updateReviewName(
    tx: TenantSession,
    input: { reviewId: string; name: string; expectedVersion: number },
  ): Promise<ReviewRecord | null> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      `UPDATE app.tabular_reviews
       SET name=$3,version=version+1,updated_at=clock_timestamp()
       WHERE org_id=$1 AND id=$2 AND version=$4 AND deleted_at IS NULL
       RETURNING id,matter_id,created_by_user_id,name,version,created_at,updated_at`,
      [ctx.orgId, input.reviewId, input.name, input.expectedVersion],
    );
    return result.rows[0] ? review(result.rows[0]) : null;
  }

  async deleteReview(
    tx: TenantSession,
    reviewId: string,
    queuePrefix: string,
  ): Promise<boolean> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<{ deleted: string }>(
      'SELECT ops.lexon_tabular_review_delete($1,$2,$3) AS deleted',
      [ctx.orgId, reviewId, queuePrefix],
    );
    return result.rows[0]?.deleted === 'deleted';
  }

  async columnCount(tx: TenantSession, reviewId: string): Promise<number> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<{ count: string }>(
      'SELECT count(*) FROM app.tabular_columns WHERE org_id=$1 AND review_id=$2',
      [ctx.orgId, reviewId],
    );
    return Number(result.rows[0]!.count);
  }

  async insertColumn(
    tx: TenantSession,
    input: {
      reviewId: string;
      label: string;
      question: string;
      outputType: TabularOutputType;
      options?: string[] | undefined;
      modelOverride?: string | undefined;
      position: number;
    },
  ): Promise<TabularColumn> {
    const { client, ctx } = requireSession(tx);
    await client.query(
      `UPDATE app.tabular_columns SET position=position+1
       WHERE org_id=$1 AND review_id=$2 AND position>=$3`,
      [ctx.orgId, input.reviewId, input.position],
    );
    const result = await client.query(
      `INSERT INTO app.tabular_columns
         (org_id,review_id,id,position,label,question,output_type,options,model_override)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING id,review_id,position,label,question,output_type,options,model_override,version`,
      [
        ctx.orgId,
        input.reviewId,
        randomUUID(),
        input.position,
        input.label,
        input.question,
        input.outputType,
        input.options ? JSON.stringify(input.options) : null,
        input.modelOverride ?? null,
      ],
    );
    const created = column(result.rows[0]);
    await client.query(
      `INSERT INTO app.tabular_cells (org_id,review_id,row_id,column_id)
       SELECT r.org_id,r.review_id,r.id,$3
       FROM app.tabular_rows r
       WHERE r.org_id=$1 AND r.review_id=$2
       ON CONFLICT DO NOTHING`,
      [ctx.orgId, input.reviewId, created.id],
    );
    return created;
  }

  async columns(tx: TenantSession, reviewId: string): Promise<TabularColumn[]> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      `SELECT id,review_id,position,label,question,output_type,options,model_override,version
       FROM app.tabular_columns WHERE org_id=$1 AND review_id=$2 ORDER BY position,id`,
      [ctx.orgId, reviewId],
    );
    return result.rows.map(column);
  }

  async updateColumn(
    tx: TenantSession,
    input: {
      reviewId: string;
      columnId: string;
      expectedVersion: number;
      label?: string | undefined;
      question?: string | undefined;
      outputType?: TabularOutputType | undefined;
      options?: string[] | null | undefined;
      modelOverride?: string | null | undefined;
    },
  ): Promise<{ column: TabularColumn | null; extractionChanged: boolean }> {
    const { client, ctx } = requireSession(tx);
    const existing = await client.query(
      `SELECT question,output_type,options,model_override FROM app.tabular_columns
       WHERE org_id=$1 AND review_id=$2 AND id=$3`,
      [ctx.orgId, input.reviewId, input.columnId],
    );
    if (!existing.rows[0]) return { column: null, extractionChanged: false };
    const before = existing.rows[0];
    const result = await client.query(
      `UPDATE app.tabular_columns SET
         label=coalesce($4,label),
         question=coalesce($5,question),
         output_type=coalesce($6,output_type),
         options=CASE WHEN $7::boolean THEN $8::jsonb ELSE options END,
         model_override=CASE WHEN $9::boolean THEN $10 ELSE model_override END,
         version=version+1,updated_at=clock_timestamp()
       WHERE org_id=$1 AND review_id=$2 AND id=$3 AND version=$11
       RETURNING id,review_id,position,label,question,output_type,options,model_override,version`,
      [
        ctx.orgId,
        input.reviewId,
        input.columnId,
        input.label ?? null,
        input.question ?? null,
        input.outputType ?? null,
        input.options !== undefined,
        input.options === undefined ? null : JSON.stringify(input.options),
        input.modelOverride !== undefined,
        input.modelOverride ?? null,
        input.expectedVersion,
      ],
    );
    const updated = result.rows[0] ? column(result.rows[0]) : null;
    const after = result.rows[0];
    const extractionChanged = Boolean(
      after &&
      (before.question !== after.question ||
        before.output_type !== after.output_type ||
        JSON.stringify(before.options) !== JSON.stringify(after.options) ||
        before.model_override !== after.model_override),
    );
    return { column: updated, extractionChanged };
  }

  async markColumnCellsStale(
    tx: TenantSession,
    reviewId: string,
    columnId: string,
  ): Promise<void> {
    const { client, ctx } = requireSession(tx);
    await client.query(
      `UPDATE app.tabular_cells SET status='stale',version=version+1,updated_at=clock_timestamp()
       WHERE org_id=$1 AND review_id=$2 AND column_id=$3
         AND NOT manually_edited AND status IN ('done','error')`,
      [ctx.orgId, reviewId, columnId],
    );
  }

  async reorderColumns(
    tx: TenantSession,
    reviewId: string,
    columnIds: string[],
  ): Promise<TabularColumn[]> {
    const { client, ctx } = requireSession(tx);
    for (const [position, id] of columnIds.entries())
      await client.query(
        'UPDATE app.tabular_columns SET position=$4,version=version+1,updated_at=clock_timestamp() WHERE org_id=$1 AND review_id=$2 AND id=$3',
        [ctx.orgId, reviewId, id, position],
      );
    return this.columns(tx, reviewId);
  }

  async deleteColumn(
    tx: TenantSession,
    reviewId: string,
    columnId: string,
  ): Promise<boolean> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      'DELETE FROM app.tabular_columns WHERE org_id=$1 AND review_id=$2 AND id=$3',
      [ctx.orgId, reviewId, columnId],
    );
    return (result.rowCount ?? 0) === 1;
  }

  async rowCount(tx: TenantSession, reviewId: string): Promise<number> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<{ count: string }>(
      'SELECT count(*) FROM app.tabular_rows WHERE org_id=$1 AND review_id=$2',
      [ctx.orgId, reviewId],
    );
    return Number(result.rows[0]!.count);
  }

  async documentVersion(
    tx: TenantSession,
    documentVersionId: string,
  ): Promise<DocumentVersionFacts | null> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      `SELECT v.id,d.display_name,d.project_id
       FROM app.document_versions v
       JOIN app.documents d ON d.org_id=v.org_id AND d.id=v.document_id
       WHERE v.org_id=$1 AND v.id=$2 AND v.status='ready'
         AND d.deleted_at IS NULL
         AND EXISTS (SELECT 1 FROM ops.document_chunk_read(v.id,0))`,
      [ctx.orgId, documentVersionId],
    );
    const row = result.rows[0];
    return row
      ? { id: row.id, displayName: row.display_name, projectId: row.project_id }
      : null;
  }

  async insertRow(
    tx: TenantSession,
    input: { reviewId: string; documentVersionId: string; position: number },
  ): Promise<TabularRow> {
    const { client, ctx } = requireSession(tx);
    await client.query(
      `UPDATE app.tabular_rows SET position=position+1
       WHERE org_id=$1 AND review_id=$2 AND position>=$3`,
      [ctx.orgId, input.reviewId, input.position],
    );
    const id = randomUUID();
    await client.query(
      `INSERT INTO app.tabular_rows (org_id,review_id,id,position,document_version_id)
       VALUES ($1,$2,$3,$4,$5)`,
      [ctx.orgId, input.reviewId, id, input.position, input.documentVersionId],
    );
    await client.query(
      `INSERT INTO app.tabular_cells (org_id,review_id,row_id,column_id)
       SELECT c.org_id,c.review_id,$3,c.id
       FROM app.tabular_columns c
       WHERE c.org_id=$1 AND c.review_id=$2
       ON CONFLICT DO NOTHING`,
      [ctx.orgId, input.reviewId, id],
    );
    const rows = await this.rows(tx, input.reviewId);
    return rows.find((row) => row.id === id)!;
  }

  async rows(tx: TenantSession, reviewId: string): Promise<TabularRow[]> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      `SELECT r.id,r.review_id,r.position,r.document_version_id,r.version,
         v.document_id,d.display_name AS document_label,d.project_id AS document_project_id,
         d.library_scope,d.library_kind
       FROM app.tabular_rows r
       JOIN app.document_versions v ON v.org_id=r.org_id AND v.id=r.document_version_id
       JOIN app.documents d ON d.org_id=v.org_id AND d.id=v.document_id
       WHERE r.org_id=$1 AND r.review_id=$2 ORDER BY r.position,r.id`,
      [ctx.orgId, reviewId],
    );
    return result.rows.map(rowDto);
  }

  async reorderRows(
    tx: TenantSession,
    reviewId: string,
    rowIds: string[],
  ): Promise<TabularRow[]> {
    const { client, ctx } = requireSession(tx);
    for (const [position, id] of rowIds.entries())
      await client.query(
        'UPDATE app.tabular_rows SET position=$4,version=version+1,updated_at=clock_timestamp() WHERE org_id=$1 AND review_id=$2 AND id=$3',
        [ctx.orgId, reviewId, id, position],
      );
    return this.rows(tx, reviewId);
  }

  async deleteRow(
    tx: TenantSession,
    reviewId: string,
    rowId: string,
  ): Promise<boolean> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      'DELETE FROM app.tabular_rows WHERE org_id=$1 AND review_id=$2 AND id=$3',
      [ctx.orgId, reviewId, rowId],
    );
    return (result.rowCount ?? 0) === 1;
  }

  async latestReviewChat(
    tx: TenantSession,
    reviewId: string,
  ): Promise<
    { chatId: string; access: 'owner' | 'reader' } | { chatId: null }
  > {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<{
      chat_id: string;
      owner_user_id: string;
    }>(
      `SELECT rc.chat_id,c.owner_user_id
       FROM app.tabular_review_chats rc
       JOIN app.chats c ON c.org_id=rc.org_id AND c.id=rc.chat_id
       WHERE rc.org_id=$1 AND rc.review_id=$2 AND c.deleted_at IS NULL
       ORDER BY (c.owner_user_id=$3) DESC,rc.created_at DESC,rc.chat_id
       LIMIT 1`,
      [ctx.orgId, reviewId, ctx.userId],
    );
    const row = result.rows[0];
    return row
      ? {
          chatId: row.chat_id,
          access: row.owner_user_id === ctx.userId ? 'owner' : 'reader',
        }
      : { chatId: null };
  }

  async cells(tx: TenantSession, reviewId: string): Promise<TabularCell[]> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      `SELECT row_id,column_id,status,value_json,citations_json,verification_state,
         manually_edited,manual_note,version,updated_at
       FROM app.tabular_cells WHERE org_id=$1 AND review_id=$2
       ORDER BY row_id,column_id`,
      [ctx.orgId, reviewId],
    );
    return result.rows.map(cell);
  }

  async estimationRows(
    tx: TenantSession,
    reviewId: string,
  ): Promise<EstimationRowRecord[]> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<{
      id: string;
      document_version_id: string;
      size_bytes: string | number;
    }>(
      `SELECT r.id,r.document_version_id,v.size_bytes
       FROM app.tabular_rows r
       JOIN app.document_versions v ON v.org_id=r.org_id AND v.id=r.document_version_id
       WHERE r.org_id=$1 AND r.review_id=$2 ORDER BY r.position,r.id`,
      [ctx.orgId, reviewId],
    );
    return result.rows.map((row) => ({
      id: row.id,
      documentVersionId: row.document_version_id,
      documentSizeBytes: Number(row.size_bytes),
    }));
  }

  async lockRun(
    tx: TenantSession,
    reviewId: string,
    runId: string,
  ): Promise<RunRecord | null> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      `SELECT id,review_id,status,generation,target_cell_count,completed_cell_count,
        error_cell_count,cancelled_cell_count,started_at,completed_at
       FROM app.tabular_runs
       WHERE org_id=$1 AND review_id=$2 AND id=$3 FOR UPDATE`,
      [ctx.orgId, reviewId, runId],
    );
    return result.rows[0] ? runDto(result.rows[0]) : null;
  }

  async cancelActiveCellsForRun(
    tx: TenantSession,
    input: { reviewId: string; runId: string },
  ): Promise<number> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      `UPDATE app.tabular_cells
       SET status='cancelled',updated_at=clock_timestamp()
       WHERE org_id=$1 AND review_id=$2 AND run_id=$3
         AND status IN ('pending','running')`,
      [ctx.orgId, input.reviewId, input.runId],
    );
    return result.rowCount ?? 0;
  }

  async markRunCancelled(
    tx: TenantSession,
    input: { reviewId: string; runId: string; cancelledCellCount: number },
  ): Promise<RunRecord> {
    const { client, ctx } = requireSession(tx);
    const updated = await client.query(
      `UPDATE app.tabular_runs
       SET status='cancelled',cancelled_by_user_id=$4,
         cancelled_cell_count=$5,completed_at=clock_timestamp(),
         updated_at=clock_timestamp()
       WHERE org_id=$1 AND review_id=$2 AND id=$3
         AND status IN ('queued','running')`,
      [
        ctx.orgId,
        input.reviewId,
        input.runId,
        ctx.userId,
        input.cancelledCellCount,
      ],
    );
    if ((updated.rowCount ?? 0) !== 1)
      throw new Error('Run cancellation conflict');
    const run = await this.lockRun(tx, input.reviewId, input.runId);
    if (!run) throw new Error('Run disappeared during cancellation');
    return run;
  }

  async latestRunGeneration(
    tx: TenantSession,
    reviewId: string,
  ): Promise<number> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<{ generation: number | null }>(
      'SELECT max(generation) AS generation FROM app.tabular_runs WHERE org_id=$1 AND review_id=$2',
      [ctx.orgId, reviewId],
    );
    return result.rows[0]?.generation ?? 0;
  }

  async insertRun(
    tx: TenantSession,
    input: {
      id: string;
      reviewId: string;
      generation: number;
      estimate: TabularRunEstimate;
    },
  ): Promise<RunRecord> {
    const { client, ctx } = requireSession(tx);
    await client.query(
      `INSERT INTO app.tabular_runs
       (org_id,review_id,id,status,triggered_by_user_id,generation,target_cell_count,
        estimated_model_calls,estimated_input_tokens_min,estimated_input_tokens_max,
        estimated_output_tokens,estimated_cost_usd_min,estimated_cost_usd_max)
       VALUES ($1,$2,$3,'queued',$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        ctx.orgId,
        input.reviewId,
        input.id,
        ctx.userId,
        input.generation,
        input.estimate.targetCellCount,
        input.estimate.estimatedModelCalls,
        input.estimate.estimatedInputTokensMin,
        input.estimate.estimatedInputTokensMax,
        input.estimate.estimatedOutputTokens,
        input.estimate.estimatedCostUsdMin,
        input.estimate.estimatedCostUsdMax,
      ],
    );
    const result = await client.query(
      `SELECT id,review_id,status,generation,target_cell_count,completed_cell_count,
        error_cell_count,cancelled_cell_count,started_at,completed_at
       FROM app.tabular_runs WHERE org_id=$1 AND review_id=$2 AND id=$3`,
      [ctx.orgId, input.reviewId, input.id],
    );
    return runDto(result.rows[0]);
  }

  async markCellsForRun(
    tx: TenantSession,
    input: {
      reviewId: string;
      runId: string;
      overwriteManualEdits: boolean;
      rowIds?: readonly string[];
      columnIds?: readonly string[];
    },
  ): Promise<number> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      `UPDATE app.tabular_cells
       SET status='pending',run_id=$3,error_code=NULL,updated_at=clock_timestamp()
       WHERE org_id=$1 AND review_id=$2
         AND status <> 'running'
         AND (
           (manually_edited AND $4::boolean)
           OR (NOT manually_edited AND status IN ('pending','error','stale','cancelled'))
         )
         AND ($5::uuid[] IS NULL OR row_id = ANY($5::uuid[]))
         AND ($6::uuid[] IS NULL OR column_id = ANY($6::uuid[]))`,
      [
        ctx.orgId,
        input.reviewId,
        input.runId,
        input.overwriteManualEdits,
        input.rowIds ?? null,
        input.columnIds ?? null,
      ],
    );
    return result.rowCount ?? 0;
  }

  async cell(
    tx: TenantSession,
    reviewId: string,
    rowId: string,
    columnId: string,
  ): Promise<TabularCell | null> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      `SELECT row_id,column_id,status,value_json,citations_json,verification_state,
         manually_edited,manual_note,version,updated_at
       FROM app.tabular_cells
       WHERE org_id=$1 AND review_id=$2 AND row_id=$3 AND column_id=$4`,
      [ctx.orgId, reviewId, rowId, columnId],
    );
    return result.rows[0] ? cell(result.rows[0]) : null;
  }

  /** Last-write-wins manual edit guarded by the optimistic cell version. The
   * status becomes done even when the same cell is mid-extraction, which makes
   * the extraction completion's pending/running conditional update skip it. */
  async manualEditCell(
    tx: TenantSession,
    input: {
      reviewId: string;
      rowId: string;
      columnId: string;
      value: TabularTypedValue | null;
      note: string | null;
      expectedVersion: number;
    },
  ): Promise<'applied' | 'conflict' | 'missing'> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      `UPDATE app.tabular_cells
       SET status='done',value_json=$5::jsonb,citations_json='[]'::jsonb,
         verification_state='not_applicable',manually_edited=true,manual_note=$6,
         manual_updated_by_user_id=$8,manual_updated_at=clock_timestamp(),
         error_code=NULL,model_id=NULL,input_tokens=NULL,output_tokens=NULL,
         cached_input_tokens=NULL,cost_usd=NULL,
         version=version+1,updated_at=clock_timestamp()
       WHERE org_id=$1 AND review_id=$2 AND row_id=$3 AND column_id=$4
         AND version=$7`,
      [
        ctx.orgId,
        input.reviewId,
        input.rowId,
        input.columnId,
        input.value ? JSON.stringify(input.value) : null,
        input.note,
        input.expectedVersion,
        ctx.userId,
      ],
    );
    if ((result.rowCount ?? 0) === 1) return 'applied';
    const existing = await client.query(
      `SELECT 1 FROM app.tabular_cells
       WHERE org_id=$1 AND review_id=$2 AND row_id=$3 AND column_id=$4`,
      [ctx.orgId, input.reviewId, input.rowId, input.columnId],
    );
    return existing.rows.length > 0 ? 'conflict' : 'missing';
  }

  async executionSnapshot(
    tx: TenantSession,
    reviewId: string,
    rowId: string,
  ): Promise<{
    row: (EstimationRowRecord & { documentId: string }) | null;
    columns: TabularColumn[];
    cells: (TabularEstimatorCell & {
      runId: string | null;
      version: number;
    })[];
  }> {
    const { client, ctx } = requireSession(tx);
    const rowResult = await client.query<{
      id: string;
      document_version_id: string;
      document_id: string;
      size_bytes: string | number;
    }>(
      `SELECT r.id,r.document_version_id,v.document_id,v.size_bytes
       FROM app.tabular_rows r
       JOIN app.document_versions v ON v.org_id=r.org_id AND v.id=r.document_version_id
       WHERE r.org_id=$1 AND r.review_id=$2 AND r.id=$3`,
      [ctx.orgId, reviewId, rowId],
    );
    const row = rowResult.rows[0];
    const cellResult = await client.query<{
      row_id: string;
      column_id: string;
      status: TabularCell['status'];
      manually_edited: boolean;
      run_id: string | null;
      version: number;
    }>(
      `SELECT row_id,column_id,status,manually_edited,run_id,version
       FROM app.tabular_cells
       WHERE org_id=$1 AND review_id=$2 AND row_id=$3`,
      [ctx.orgId, reviewId, rowId],
    );
    return {
      row: row
        ? {
            id: row.id,
            documentVersionId: row.document_version_id,
            documentId: row.document_id,
            documentSizeBytes: Number(row.size_bytes),
          }
        : null,
      columns: await this.columns(tx, reviewId),
      cells: cellResult.rows.map((cell) => ({
        rowId: cell.row_id,
        columnId: cell.column_id,
        status: cell.status,
        manuallyEdited: cell.manually_edited,
        runId: cell.run_id,
        version: cell.version,
      })),
    };
  }

  async markRowCellsRunning(
    tx: TenantSession,
    input: { reviewId: string; runId: string; rowId: string },
  ): Promise<readonly string[]> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<{ column_id: string }>(
      `UPDATE app.tabular_cells
       SET status='running',updated_at=clock_timestamp()
       WHERE org_id=$1 AND review_id=$2 AND run_id=$3 AND row_id=$4 AND status='pending'
       RETURNING column_id`,
      [ctx.orgId, input.reviewId, input.runId, input.rowId],
    );
    return result.rows.map((row) => row.column_id);
  }

  async completeExtractionGroup(
    tx: TenantSession,
    input: {
      reviewId: string;
      runId: string;
      rowId: string;
      generation: number;
      cells: readonly {
        columnId: string;
        outcome: 'done' | 'error';
        value: TabularTypedValue | null;
        citations: TabularCell['citations'];
        verificationState: TabularCell['verificationState'];
        errorCode: string | null;
        modelId: string | null;
        inputTokens: number | null;
        outputTokens: number | null;
        cachedInputTokens: number | null;
        costUsd: string | null;
      }[];
      usage: {
        modelCalls: number;
        inputTokens: number;
        outputTokens: number;
        cachedInputTokens: number;
        costUsd: string;
      };
    },
  ): Promise<'applied' | 'superseded'> {
    const { client, ctx } = requireSession(tx);
    const run = await this.lockRun(tx, input.reviewId, input.runId);
    if (
      !run ||
      run.generation !== input.generation ||
      run.status === 'cancelled' ||
      run.status === 'completed' ||
      run.status === 'completed_with_errors' ||
      run.status === 'failed'
    )
      return 'superseded';
    let transitionedCells = 0;
    for (const cell of input.cells) {
      const updated = await client.query(
        `UPDATE app.tabular_cells
         SET status=$5,value_json=$6::jsonb,citations_json=$7::jsonb,
           verification_state=$15,
           model_id=$8,input_tokens=$9,output_tokens=$10,cached_input_tokens=$11,
           cost_usd=$12,error_code=$13,manually_edited=false,manual_note=NULL,
           manual_updated_by_user_id=NULL,manual_updated_at=NULL,
           version=version+1,updated_at=clock_timestamp()
         WHERE org_id=$1 AND review_id=$2 AND row_id=$3 AND column_id=$4
           AND run_id=$14 AND status IN ('pending','running')`,
        [
          ctx.orgId,
          input.reviewId,
          input.rowId,
          cell.columnId,
          cell.outcome === 'done' ? 'done' : 'error',
          cell.value ? JSON.stringify(cell.value) : null,
          JSON.stringify(cell.citations),
          cell.modelId,
          cell.inputTokens,
          cell.outputTokens,
          cell.cachedInputTokens,
          cell.costUsd,
          cell.errorCode,
          input.runId,
          cell.verificationState,
        ],
      );
      transitionedCells += updated.rowCount ?? 0;
    }
    // Usage settles only when this delivery transitioned at least one cell —
    // a duplicate delivery that moved nothing must not double-count. Run
    // count/status reconciliation is idempotent and always runs, so a race
    // lost to a manual edit still reconciles the run to a terminal state.
    const settledUsage =
      transitionedCells > 0
        ? input.usage
        : {
            modelCalls: 0,
            inputTokens: 0,
            outputTokens: 0,
            cachedInputTokens: 0,
            costUsd: '0',
          };
    await client.query(
      `WITH counts AS (
         SELECT
           count(*) FILTER (WHERE status='done')::integer AS done,
           count(*) FILTER (WHERE status='error')::integer AS errors,
           count(*) FILTER (WHERE status='cancelled')::integer AS cancelled
         FROM app.tabular_cells
         WHERE org_id=$1 AND review_id=$2 AND run_id=$3
       )
       UPDATE app.tabular_runs r
       SET actual_model_calls=r.actual_model_calls+$4,
         actual_input_tokens=r.actual_input_tokens+$5,
         actual_output_tokens=r.actual_output_tokens+$6,
         actual_cached_input_tokens=r.actual_cached_input_tokens+$7,
         actual_cost_usd=r.actual_cost_usd+$8::numeric,
         completed_cell_count=counts.done,
         error_cell_count=counts.errors,
         cancelled_cell_count=counts.cancelled,
         started_at=coalesce(r.started_at,clock_timestamp()),
         status=CASE
           WHEN counts.done+counts.errors+counts.cancelled>=r.target_cell_count
             THEN CASE WHEN counts.errors>0 THEN 'completed_with_errors' ELSE 'completed' END
           ELSE 'running' END,
         completed_at=CASE
           WHEN counts.done+counts.errors+counts.cancelled>=r.target_cell_count
             THEN clock_timestamp() ELSE NULL END,
         updated_at=clock_timestamp()
       FROM counts
       WHERE r.org_id=$1 AND r.review_id=$2 AND r.id=$3
         AND r.status IN ('queued','running')`,
      [
        ctx.orgId,
        input.reviewId,
        input.runId,
        settledUsage.modelCalls,
        settledUsage.inputTokens,
        settledUsage.outputTokens,
        settledUsage.cachedInputTokens,
        settledUsage.costUsd,
      ],
    );
    return 'applied';
  }

  async listShares(
    tx: TenantSession,
    reviewId: string,
  ): Promise<TabularShare[]> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<{
      user_id: string;
      email: string;
      name: string | null;
      role: 'viewer' | 'editor';
      created_at: Date;
    }>(
      `SELECT user_id,email,name,role,created_at
       FROM ops.lexon_tabular_review_share_list($1,$2)`,
      [ctx.orgId, reviewId],
    );
    return result.rows.map((row) => ({
      userId: row.user_id,
      email: row.email,
      displayName: row.name,
      role: row.role,
      createdAt: row.created_at.toISOString(),
    }));
  }

  async upsertShare(
    tx: TenantSession,
    input: {
      reviewId: string;
      userId: string;
      role: 'viewer' | 'editor';
    },
  ): Promise<'inserted' | 'updated' | 'missing'> {
    const { client, ctx } = requireSession(tx);
    const member = await client.query(
      `SELECT 1 FROM auth.member WHERE organization_id=$1 AND user_id=$2`,
      [ctx.orgId, input.userId],
    );
    if (!member.rows.length) return 'missing';
    const updated = await client.query(
      `UPDATE app.tabular_review_shares SET role=$4,updated_at=clock_timestamp()
       WHERE org_id=$1 AND review_id=$2 AND user_id=$3`,
      [ctx.orgId, input.reviewId, input.userId, input.role],
    );
    if (updated.rowCount === 1) return 'updated';
    await client.query(
      `INSERT INTO app.tabular_review_shares (org_id,review_id,user_id,role,granted_by_user_id)
       VALUES ($1,$2,$3,$4,$5)`,
      [ctx.orgId, input.reviewId, input.userId, input.role, ctx.userId],
    );
    return 'inserted';
  }

  async deleteShare(
    tx: TenantSession,
    reviewId: string,
    userId: string,
  ): Promise<boolean> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      `DELETE FROM app.tabular_review_shares WHERE org_id=$1 AND review_id=$2 AND user_id=$3`,
      [ctx.orgId, reviewId, userId],
    );
    return result.rowCount === 1;
  }
}
