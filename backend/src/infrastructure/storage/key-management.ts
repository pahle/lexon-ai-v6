import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from 'node:crypto';
import { requireSession, type TenantSession } from '../db/index.js';

/**
 * F7 task 4 — the organization key provider. Each organization owns one
 * data-encryption key, stored only as a wrap under the deployment's
 * key-encryption key; plaintext DEKs exist in process memory for the span
 * of a single operation and never touch the database, the logs, or error
 * messages. The wrap binds the organization and the key id as authenticated
 * data, so rows cannot be swapped across organizations or key generations.
 *
 * Wire layout of wrapped_dek: 12-byte random nonce || ciphertext || 16-byte
 * tag (AES-256-GCM, AAD = orgId || dekId as raw uuid bytes).
 */
/**
 * The migrator/ops connection rewrap and destruction run on. lexon_app
 * deliberately holds no UPDATE grant on organization_keys: a tenant-context
 * defect must never overwrite wrapped key material and crypto-shred the
 * organization, so both mutations are operator operations outside the app
 * role's reach.
 */
export type OrganizationKeyOpsConnection = {
  query: (
    text: string,
    values?: readonly unknown[],
  ) => Promise<{ rows: unknown[]; rowCount: number | null }>;
};

export interface OrganizationKeyProvider {
  getOrCreateDek(
    tx: TenantSession,
    orgId: string,
  ): Promise<{ dekId: string; dek: Uint8Array; created: boolean }>;
  rewrapAll(
    ops: OrganizationKeyOpsConnection,
    orgId: string,
    newKekKid: string,
  ): Promise<number>;
  destroyDekForTest(
    ops: OrganizationKeyOpsConnection,
    orgId: string,
  ): Promise<void>;
}

export interface OrganizationKeyProviderOptions {
  readonly activeKekKid: string;
  readonly resolveKek: (kid: string) => Uint8Array;
}

const WRAP_NONCE_LENGTH = 12;
const WRAP_TAG_LENGTH = 16;

function uuidBytes(id: string): Uint8Array {
  return new Uint8Array(Buffer.from(id.replaceAll('-', ''), 'hex'));
}

function wrapAad(orgId: string, dekId: string): Uint8Array {
  return new Uint8Array(
    Buffer.concat([
      Buffer.from(uuidBytes(orgId)),
      Buffer.from(uuidBytes(dekId)),
    ]),
  );
}

function wrapDek(
  kek: Uint8Array,
  orgId: string,
  dekId: string,
  dek: Uint8Array,
): Uint8Array {
  const nonce = randomBytes(WRAP_NONCE_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(kek), nonce);
  cipher.setAAD(Buffer.from(wrapAad(orgId, dekId)));
  const body = Buffer.concat([cipher.update(Buffer.from(dek)), cipher.final()]);
  return new Uint8Array(Buffer.concat([nonce, body, cipher.getAuthTag()]));
}

function unwrapDek(
  kek: Uint8Array,
  orgId: string,
  dekId: string,
  wrapped: Uint8Array,
): Uint8Array {
  if (wrapped.length !== WRAP_NONCE_LENGTH + 32 + WRAP_TAG_LENGTH)
    throw new Error('Organization key material malformed');
  const nonce = wrapped.subarray(0, WRAP_NONCE_LENGTH);
  const tag = wrapped.subarray(wrapped.length - WRAP_TAG_LENGTH);
  const body = wrapped.subarray(
    WRAP_NONCE_LENGTH,
    wrapped.length - WRAP_TAG_LENGTH,
  );
  const decipher = createDecipheriv(
    'aes-256-gcm',
    Buffer.from(kek),
    Buffer.from(nonce),
  );
  decipher.setAAD(Buffer.from(wrapAad(orgId, dekId)));
  decipher.setAuthTag(Buffer.from(tag));
  try {
    return new Uint8Array(
      Buffer.concat([decipher.update(Buffer.from(body)), decipher.final()]),
    );
  } catch {
    // Unwrap failures never surface material or causes — a wrong KEK, a
    // tampered row and a cross-org row swap are indistinguishable here.
    throw new Error('Organization key material unreadable');
  }
}

interface KeyRow {
  dek_id: string;
  kek_kid: string;
  wrapped_dek: Uint8Array;
  destroyed_at: Date | null;
}

const SELECT_ROW = `SELECT dek_id, kek_kid, wrapped_dek, destroyed_at
     FROM app.organization_keys WHERE org_id=$1`;

async function selectRow(
  tx: TenantSession,
  orgId: string,
): Promise<KeyRow | null> {
  const { client } = requireSession(tx);
  const result = await client.query<KeyRow>(SELECT_ROW, [orgId]);
  return result.rows[0] ?? null;
}

async function selectRowOps(
  ops: OrganizationKeyOpsConnection,
  orgId: string,
): Promise<KeyRow | null> {
  const result = await ops.query(SELECT_ROW, [orgId]);
  return (result.rows[0] as KeyRow | undefined) ?? null;
}

export function createOrganizationKeyProvider(
  options: OrganizationKeyProviderOptions,
): OrganizationKeyProvider {
  function unwrapRow(orgId: string, row: KeyRow) {
    const kek = options.resolveKek(row.kek_kid);
    return {
      dekId: row.dek_id,
      dek: unwrapDek(kek, orgId, row.dek_id, new Uint8Array(row.wrapped_dek)),
    };
  }
  return {
    async getOrCreateDek(tx, orgId) {
      const existing = await selectRow(tx, orgId);
      if (existing) {
        if (existing.destroyed_at)
          throw new Error('Organization key material unavailable');
        return { ...unwrapRow(orgId, existing), created: false };
      }
      const dek = new Uint8Array(randomBytes(32));
      const dekId = randomUUID();
      const kek = options.resolveKek(options.activeKekKid);
      const wrapped = wrapDek(kek, orgId, dekId, dek);
      const { client } = requireSession(tx);
      const inserted = await client.query(
        `INSERT INTO app.organization_keys (org_id,dek_id,kek_kid,wrapped_dek)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (org_id) DO NOTHING`,
        [orgId, dekId, options.activeKekKid, Buffer.from(wrapped)],
      );
      if ((inserted.rowCount ?? 0) === 1) return { dekId, dek, created: true };
      // A concurrent first-use won the race: hand out the winner's key so
      // every caller in the organization converges on exactly one row.
      const winner = await selectRow(tx, orgId);
      if (!winner || winner.destroyed_at)
        throw new Error('Organization key material unavailable');
      return { ...unwrapRow(orgId, winner), created: false };
    },
    async rewrapAll(ops, orgId, newKekKid) {
      const existing = await selectRowOps(ops, orgId);
      if (!existing || existing.destroyed_at) return 0;
      const { dek } = unwrapRow(orgId, existing);
      const kek = options.resolveKek(newKekKid);
      const wrapped = wrapDek(kek, orgId, existing.dek_id, dek);
      // The rewrap touches only the wrapping columns: the DEK id — and
      // therefore every object encrypted under it — is untouched, which is
      // exactly what makes rotation independent of the ciphertext at rest.
      const updated = await ops.query(
        `UPDATE app.organization_keys SET kek_kid=$3, wrapped_dek=$4
         WHERE org_id=$1 AND dek_id=$2 AND destroyed_at IS NULL`,
        [orgId, existing.dek_id, newKekKid, Buffer.from(wrapped)],
      );
      if ((updated.rowCount ?? 0) > 0) {
        // document.kek_rewrapped.v1 — same transaction as the rewrap, so a
        // rolled-back rotation leaves no audit row. Operator operation: no
        // actor. Metadata carries the dek id only — never key material,
        // never even the key ids, which the ids/counts-only contract does
        // not admit for key events.
        await ops.query(
          `INSERT INTO ops.audit_events
           (event_id,version,type,occurred_at,outcome,org_id,metadata)
           VALUES ($1,1,'document.kek_rewrapped.v1',clock_timestamp(),'success',$2,$3)`,
          [randomUUID(), orgId, JSON.stringify({ dekId: existing.dek_id })],
        );
      }
      return updated.rowCount ?? 0;
    },
    async destroyDekForTest(ops, orgId) {
      await ops.query(
        `UPDATE app.organization_keys SET destroyed_at=clock_timestamp()
         WHERE org_id=$1 AND destroyed_at IS NULL`,
        [orgId],
      );
    },
  };
}
