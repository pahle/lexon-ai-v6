// F13 XLSX export worker — runs strictly inside document-worker. Reads the
// review grid under the requester's tenant context, streams the neutralized
// workbook through EncryptedObjectStorage under the org DEK, and marks the
// export row ready/failed in the same conditional transaction style as
// extraction. Byte content never touches logs; failures carry safe codes.
import { PassThrough } from 'node:stream';
import { Injectable } from '@nestjs/common';
import {
  TenantDatabase,
  requireSession,
} from '../../../infrastructure/db/index.js';
import {
  EncryptedObjectStorage,
  type OrganizationKeyProvider,
} from '../../../infrastructure/storage/index.js';
import { TabularReviewRepository } from '../tabular-review.repository.js';
import type { ReviewStreamPublisher } from '../tabular-review-streams.js';
import {
  EXPORT_BYTE_LIMIT,
  TabularExportBoundsError,
  writeTabularExportWorkbook,
} from './tabular-export-workbook.js';
import { markExportFailed, markExportReady } from './tabular-export.service.js';

@Injectable()
export class TabularExportWorker {
  constructor(
    private readonly database: TenantDatabase,
    private readonly encrypted: EncryptedObjectStorage,
    private readonly keys: OrganizationKeyProvider,
    private readonly repository: TabularReviewRepository,
    private readonly publisher?: ReviewStreamPublisher,
  ) {}

  /** Executes one export delivery; idempotent through the conditional
   * queued→running claim, mirroring the extraction generation fence. */
  async executeExport(job: {
    ctx: Readonly<{ orgId: string; userId?: string }>;
    payload: unknown;
  }): Promise<void> {
    const payload = job.payload as { reviewId: string; exportId: string };
    const orgId = job.ctx.orgId;
    let terminalStatus: 'ready' | 'failed' | null = null;
    await this.database.withTenant(
      { orgId, userId: job.ctx.userId ?? '' },
      async (tx) => {
        const { client, ctx } = requireSession(tx);
        const claimed = await client.query(
          `UPDATE app.tabular_exports SET status='running', updated_at=clock_timestamp()
         WHERE org_id=$1 AND review_id=$2 AND id=$3 AND status='queued'`,
          [orgId, payload.reviewId, payload.exportId],
        );
        if ((claimed.rowCount ?? 0) === 0) return;
        try {
          const columns = await this.repository.columns(tx, payload.reviewId);
          const rows = await this.repository.rows(tx, payload.reviewId);
          const cells = await this.repository.cells(tx, payload.reviewId);
          const review = await client.query<{ name: string }>(
            'SELECT name FROM app.tabular_reviews WHERE org_id=$1 AND id=$2',
            [ctx.orgId, payload.reviewId],
          );
          if (!review.rows[0]) throw new Error('export source missing');
          const stream = new PassThrough();
          const chunks: Buffer[] = [];
          let buffered = 0;
          stream.on('data', (chunk: Buffer) => {
            buffered += chunk.length;
            if (buffered > EXPORT_BYTE_LIMIT * 2)
              stream.destroy(
                new TabularExportBoundsError('export byte limit exceeded'),
              );
            else chunks.push(Buffer.from(chunk));
          });
          await writeTabularExportWorkbook(
            {
              reviewName: review.rows[0].name,
              columns,
              rows,
              cells,
            },
            stream,
          );
          const plaintext = Buffer.concat(chunks);
          const dek = await this.keys.getOrCreateDek(tx, orgId);
          // The export id is a UUID — the encryption format hex-binds it as the
          // authenticated object identity, so no derived id is needed.
          const objectId = payload.exportId;
          const objectKey = `active/${orgId}/tabular-exports/${payload.reviewId}/${payload.exportId}`;
          await this.encrypted.writeActive({
            key: objectKey,
            orgId,
            objectId,
            plaintextLength: plaintext.length,
            plaintext: new Uint8Array(plaintext),
            dekId: dek.dekId,
            dek: dek.dek,
          });
          await markExportReady(
            tx,
            payload.reviewId,
            payload.exportId,
            objectKey,
          );
          terminalStatus = 'ready';
        } catch (error) {
          await markExportFailed(
            tx,
            payload.reviewId,
            payload.exportId,
            error instanceof TabularExportBoundsError
              ? 'TABULAR_EXPORT_BOUNDS'
              : 'TABULAR_EXPORT_FAILED',
          );
          terminalStatus = 'failed';
        }
      },
    );
    if (terminalStatus)
      await this.publisher?.publish(payload.reviewId, {
        type: 'export_status',
        reviewId: payload.reviewId,
        exportId: payload.exportId,
        status: terminalStatus,
        occurredAt: new Date().toISOString(),
      });
  }
}
