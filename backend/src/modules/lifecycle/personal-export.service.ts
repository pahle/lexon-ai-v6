import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type {
  PersonalExportJob,
  PersonalExportJobPage,
} from '@lexon/contracts';
import { strToU8 } from 'fflate';
import {
  requireSession,
  TenantDatabase,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import type {
  EncryptedObjectStorage,
  OrganizationKeyProvider,
  StoragePort,
} from '../../infrastructure/storage/index.js';
import { AuditService } from '../audit/index.js';
import { IdentityError } from '../identity-access/index.js';
import {
  streamZip,
  zipStreamLength,
  type ZipStreamEntry,
} from './zip-stream.js';

type Ctx = { orgId: string; userId: string; role: string };
const SERVICE_ORG = '00000000-0000-4000-8000-000000000000';

type ResourceKind = 'chat' | 'document' | 'memory' | 'workflow' | 'quickAction';
interface ResourceRow {
  org_id: string;
  id: string;
  version_id: string | null;
  payload: Record<string, unknown>;
}
interface MessageRow {
  id: string;
  parent_message_id: string | null;
  role: 'user' | 'assistant';
  user_text: string | null;
  effort: string | null;
  run_id: string | null;
  assistant_text: string | null;
  run_status: string | null;
  created_at: Date;
}

const ZERO_UUID = '00000000-0000-0000-0000-000000000000';
const DOCUMENT_READ_CHUNK = 1024 * 1024;

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0)
    throw new Error(`Invalid personal export ${field}`);
  return value;
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function byteEntry(name: string, bytes: Uint8Array): ZipStreamEntry {
  return {
    name,
    size: bytes.length,
    open: async function* () {
      yield bytes;
    },
  };
}

function jsonEntry(name: string, value: unknown): ZipStreamEntry {
  return byteEntry(name, strToU8(JSON.stringify(value, null, 2)));
}

function safeArchiveFileName(name: string): string {
  const withoutControls = Array.from(name)
    .filter((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code >= 32 && code !== 127;
    })
    .join('');
  const cleaned = withoutControls.replace(/[\\/]/g, '_').trim();
  return cleaned || 'file';
}

function payloadWithIds(row: ResourceRow): Record<string, unknown> {
  return {
    orgId: row.org_id,
    id: row.id,
    ...(row.version_id ? { versionId: row.version_id } : {}),
    ...row.payload,
  };
}

@Injectable()
export class PersonalExportService {
  private readonly audit = new AuditService();

  constructor(
    private readonly database: TenantDatabase,
    private readonly encrypted: EncryptedObjectStorage,
    private readonly keys: OrganizationKeyProvider,
    private readonly storage: StoragePort,
  ) {}

  async request(ctx: Ctx): Promise<{ id: string; status: 'queued' }> {
    const id = randomUUID();
    return this.database.withTenant(ctx, async (tx) => {
      const { client } = requireSession(tx);
      try {
        await client.query(
          `INSERT INTO app.personal_export_jobs(id,user_id,storage_org_id)
           VALUES($1,$2,$3)`,
          [id, ctx.userId, ctx.orgId],
        );
      } catch (error) {
        if ((error as { code?: string }).code === '23505')
          throw new IdentityError('EXPORT_ACTIVE', 409);
        throw error;
      }
      await this.audit.append(tx, {
        version: 1,
        eventId: randomUUID(),
        occurredAt: new Date().toISOString(),
        type: 'personal_export.requested.v1',
        outcome: 'success',
        orgId: ctx.orgId,
        actorUserId: ctx.userId,
        metadata: { exportId: id },
      });
      return { id, status: 'queued' as const };
    });
  }

  async download(
    ctx: Ctx,
    exportId: string,
  ): Promise<{ filename: string; bytes: Uint8Array }> {
    return this.database.withTenant(ctx, async (tx) => {
      const { client } = requireSession(tx);
      const result = await client.query<{
        id: string;
        storage_org_id: string;
        status: string;
        object_key: string | null;
        expires_at: Date | null;
      }>('SELECT * FROM app.personal_export_jobs WHERE id=$1', [exportId]);
      const row = result.rows[0];
      if (
        !row ||
        row.status !== 'completed' ||
        !row.object_key ||
        !row.expires_at ||
        row.expires_at <= new Date()
      )
        throw new IdentityError('NOT_FOUND', 404);
      await this.assertActiveMember(tx, row.storage_org_id, ctx.userId).catch(
        () => {
          throw new IdentityError('NOT_FOUND', 404);
        },
      );
      const key = await this.keys.getOrCreateDek(tx, row.storage_org_id);
      const bytes = await this.encrypted.readActive({
        key: row.object_key,
        orgId: row.storage_org_id,
        objectId: row.id,
        dekId: key.dekId,
        dek: key.dek,
      });
      await this.audit.append(tx, {
        version: 1,
        eventId: randomUUID(),
        occurredAt: new Date().toISOString(),
        type: 'personal_export.downloaded.v1',
        outcome: 'success',
        orgId: ctx.orgId,
        actorUserId: ctx.userId,
        metadata: { exportId: row.id, byteCount: bytes.length },
      });
      return { filename: `personal-export-${row.id}.zip`, bytes };
    });
  }

  async list(ctx: Ctx): Promise<PersonalExportJobPage> {
    return this.database.withTenant(ctx, async (tx) => {
      const { client } = requireSession(tx);
      const result = await client.query<{
        id: string;
        status: PersonalExportJob['status'];
        file_count: number | null;
        byte_count: number | null;
        error_code: string | null;
        created_at: Date;
        completed_at: Date | null;
        expires_at: Date | null;
      }>(
        `SELECT * FROM app.personal_export_jobs
         WHERE user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 20`,
        [ctx.userId],
      );
      return {
        items: result.rows.map((row) => ({
          exportId: row.id,
          status: row.status,
          fileCount: row.file_count,
          byteCount: row.byte_count,
          errorCode: row.error_code,
          createdAt: row.created_at.toISOString(),
          completedAt: row.completed_at?.toISOString() ?? null,
          expiresAt: row.expires_at?.toISOString() ?? null,
        })),
      };
    });
  }

  /** Expiry deletes ciphertext first and only then converges the job row. */
  async expireDue(now = new Date()): Promise<number> {
    const expired = await this.database.withTenant(
      { orgId: SERVICE_ORG },
      async (tx) => {
        const { client } = requireSession(tx);
        const rows = await client.query<{
          id: string;
          user_id: string;
          storage_org_id: string;
          object_key: string;
        }>('SELECT * FROM ops.personal_export_expired($1)', [now]);
        return rows.rows;
      },
    );
    let count = 0;
    for (const row of expired) {
      try {
        await this.storage.delete(row.object_key);
      } catch {
        // Missing ciphertext is already converged.
      }
      await this.database.withTenant(
        { orgId: row.storage_org_id, userId: row.user_id },
        async (tx) => {
          const { client } = requireSession(tx);
          await client.query(
            `UPDATE app.personal_export_jobs SET status='expired',object_key=NULL
             WHERE id=$1 AND status='completed' AND expires_at<=$2`,
            [row.id, now],
          );
        },
      );
      count += 1;
    }
    return count;
  }

  /** Processes at most one export. Resource metadata is claimed in bounded
   * service-lane batches; JSON metadata entries are small bounded files and
   * original document bytes stream through the ZIP/object-encryption lanes. */
  async processNext(now = new Date()): Promise<boolean> {
    const claimed = await this.database.withTenant(
      { orgId: SERVICE_ORG },
      async (tx) => {
        const { client } = requireSession(tx);
        const result = await client.query<{
          id: string;
          user_id: string;
          storage_org_id: string;
        }>('SELECT * FROM ops.personal_export_claim_next($1)', [now]);
        return result.rows[0] ?? null;
      },
    );
    if (!claimed) return false;
    try {
      const planned = await this.database.withTenant(
        { orgId: SERVICE_ORG },
        async (tx) => this.planArchive(tx, claimed.user_id, now),
      );
      const manifest = {
        version: 1,
        fileCount: planned.entries.length + 1,
        generatedAt: now.toISOString(),
        excludes: [
          'key material',
          'password hashes',
          'sessions and tokens',
          'foreign organization content',
        ],
      };
      const entries = [
        ...planned.entries,
        jsonEntry('manifest.json', manifest),
      ];
      const plaintextLength = zipStreamLength(entries);
      const objectKey = `personal-exports/${claimed.user_id}/${claimed.id}.zip`;
      await this.database.withTenant(
        { orgId: claimed.storage_org_id, userId: claimed.user_id },
        async (tx) => {
          await this.assertActiveMember(
            tx,
            claimed.storage_org_id,
            claimed.user_id,
          );
          const key = await this.keys.getOrCreateDek(
            tx,
            claimed.storage_org_id,
          );
          await this.encrypted.writeActive({
            key: objectKey,
            orgId: claimed.storage_org_id,
            objectId: claimed.id,
            plaintextLength,
            plaintext: streamZip(entries),
            dekId: key.dekId,
            dek: key.dek,
          });
          const { client } = requireSession(tx);
          await client.query(
            `UPDATE app.personal_export_jobs
             SET status='completed',object_key=$2,file_count=$3,byte_count=$4,
               completed_at=$5::timestamptz,expires_at=$5::timestamptz+interval '15 minutes'
             WHERE id=$1 AND status='running'`,
            [claimed.id, objectKey, entries.length, plaintextLength, now],
          );
          await this.audit.append(tx, {
            version: 1,
            eventId: randomUUID(),
            occurredAt: now.toISOString(),
            type: 'personal_export.finished.v1',
            outcome: 'success',
            orgId: claimed.storage_org_id,
            metadata: {
              exportId: claimed.id,
              fileCount: entries.length,
              byteCount: plaintextLength,
            },
          });
        },
      );
      return true;
    } catch (error) {
      await this.database
        .withTenant(
          { orgId: claimed.storage_org_id, userId: claimed.user_id },
          async (tx) => {
            const { client } = requireSession(tx);
            await client.query(
              `UPDATE app.personal_export_jobs SET status='failed',error_code=$2
             WHERE id=$1 AND status='running'`,
              [
                claimed.id,
                error instanceof Error &&
                error.message === 'authorization_revoked'
                  ? 'authorization_revoked'
                  : 'export_failed',
              ],
            );
          },
        )
        .catch(() => undefined);
    }
    return true;
  }

  private async planArchive(
    tx: TenantSession,
    userId: string,
    now: Date,
  ): Promise<{ entries: ZipStreamEntry[] }> {
    const { client } = requireSession(tx);
    const profileResult = await client.query<{ profile: unknown }>(
      'SELECT ops.personal_export_profile($1) AS profile',
      [userId],
    );
    const resources = {
      chat: await this.collectResources(tx, userId, 'chat'),
      document: await this.collectResources(tx, userId, 'document'),
      memory: await this.collectResources(tx, userId, 'memory'),
      workflow: await this.collectResources(tx, userId, 'workflow'),
      quickAction: await this.collectResources(tx, userId, 'quickAction'),
    };
    const entries: ZipStreamEntry[] = [
      byteEntry(
        'README.txt',
        strToU8(
          'This archive contains personal data owned by the requesting user. Downloads expire 15 minutes after completion.\n',
        ),
      ),
      jsonEntry('profile.json', profileResult.rows[0]?.profile ?? null),
      jsonEntry('conversations/index.json', {
        version: 1,
        chats: resources.chat.map((chat) => ({
          orgId: chat.org_id,
          chatId: chat.id,
          title: optionalString(chat.payload.title),
          lastActivityAt: chat.payload.lastActivityAt,
        })),
      }),
    ];

    for (const chat of resources.chat) {
      const messages = await this.collectMessages(
        tx,
        userId,
        chat.org_id,
        chat.id,
        now,
      );
      entries.push(
        jsonEntry(`conversations/${chat.org_id}/${chat.id}.json`, {
          chat: payloadWithIds(chat),
          messages: messages.map((message) => ({
            id: message.id,
            parentMessageId: message.parent_message_id,
            role: message.role,
            text:
              message.role === 'user'
                ? message.user_text
                : message.assistant_text,
            effort: message.effort,
            runId: message.run_id,
            runStatus: message.run_status,
            createdAt: message.created_at.toISOString(),
          })),
        }),
      );
    }

    for (const document of resources.document)
      entries.push(this.documentEntry(document, userId));

    const memory = resources.memory.map(payloadWithIds);
    entries.push(
      jsonEntry('memory/personal.json', {
        version: 1,
        items: memory.filter((item) => item.scope === 'user'),
      }),
      jsonEntry('memory/matter-created-by-user.json', {
        version: 1,
        items: memory.filter((item) => item.scope === 'project'),
      }),
      jsonEntry('workflows/personal.json', {
        version: 1,
        workflows: resources.workflow.map(payloadWithIds),
      }),
      jsonEntry('quick-actions/personal.json', {
        version: 1,
        quickActions: resources.quickAction.map(payloadWithIds),
      }),
    );
    return { entries };
  }

  private async collectResources(
    tx: TenantSession,
    userId: string,
    kind: ResourceKind,
    batchSize = 100,
  ): Promise<ResourceRow[]> {
    const { client } = requireSession(tx);
    const rows: ResourceRow[] = [];
    let afterOrg = ZERO_UUID;
    let afterId = ZERO_UUID;
    let afterVersion = ZERO_UUID;
    for (;;) {
      const result = await client.query<ResourceRow>(
        'SELECT * FROM ops.personal_export_resource_batch($1,$2,$3,$4,$5,$6)',
        [userId, kind, afterOrg, afterId, afterVersion, batchSize],
      );
      rows.push(...result.rows);
      if (result.rows.length < batchSize) break;
      const last = result.rows[result.rows.length - 1]!;
      afterOrg = last.org_id;
      afterId = last.id;
      afterVersion = last.version_id ?? ZERO_UUID;
    }
    return rows;
  }

  private async collectMessages(
    tx: TenantSession,
    userId: string,
    orgId: string,
    chatId: string,
    before: Date,
    batchSize = 100,
  ): Promise<MessageRow[]> {
    const { client } = requireSession(tx);
    const rows: MessageRow[] = [];
    let afterCreated: Date | null = null;
    let afterId = ZERO_UUID;
    for (;;) {
      const result: { rows: MessageRow[] } = await client.query<MessageRow>(
        'SELECT * FROM ops.personal_export_message_batch($1,$2,$3,$4,$5,$6,$7)',
        [userId, orgId, chatId, before, afterCreated, afterId, batchSize],
      );
      rows.push(...result.rows);
      if (result.rows.length < batchSize) break;
      const last: MessageRow = result.rows[result.rows.length - 1]!;
      afterCreated = last.created_at;
      afterId = last.id;
    }
    return rows;
  }

  private async assertActiveMember(
    tx: TenantSession,
    orgId: string,
    userId: string,
  ): Promise<void> {
    const { client } = requireSession(tx);
    const result = await client.query<{ ok: boolean }>(
      'SELECT ops.lexon_org_member($1,$2) AS ok',
      [orgId, userId],
    );
    if (result.rows[0]?.ok !== true) throw new Error('authorization_revoked');
  }

  private documentEntry(row: ResourceRow, userId: string): ZipStreamEntry {
    const versionId = requiredString(row.version_id, 'document version');
    const objectKey = requiredString(row.payload.objectKey, 'object key');
    const fileName = safeArchiveFileName(
      requiredString(row.payload.originalFileName, 'document file name'),
    );
    const size = Number(row.payload.sizeBytes);
    if (!Number.isSafeInteger(size) || size < 0)
      throw new Error('Invalid personal export document size');
    return {
      name: `documents/${row.org_id}/${row.id}/${versionId}-${fileName}`,
      size,
      open: () =>
        this.streamDocument({
          orgId: row.org_id,
          userId,
          versionId,
          objectKey,
          size,
        }),
    };
  }

  private async *streamDocument(input: {
    orgId: string;
    userId: string;
    versionId: string;
    objectKey: string;
    size: number;
  }): AsyncIterable<Uint8Array> {
    const key = await this.database.withTenant(
      { orgId: input.orgId, userId: input.userId },
      async (tx) => {
        const { client } = requireSession(tx);
        const member = await client.query<{ ok: boolean }>(
          'SELECT ops.lexon_org_member($1,$2) AS ok',
          [input.orgId, input.userId],
        );
        if (member.rows[0]?.ok !== true)
          throw new Error('authorization_revoked');
        return this.keys.getOrCreateDek(tx, input.orgId);
      },
    );
    for (let start = 0; start < input.size; start += DOCUMENT_READ_CHUNK) {
      const endInclusive = Math.min(
        start + DOCUMENT_READ_CHUNK - 1,
        input.size - 1,
      );
      yield await this.encrypted.readActive({
        key: input.objectKey,
        orgId: input.orgId,
        objectId: input.versionId,
        dekId: key.dekId,
        dek: key.dek,
        range: { start, endInclusive },
      });
    }
  }
}
