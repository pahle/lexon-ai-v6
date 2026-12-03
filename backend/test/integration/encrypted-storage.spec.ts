import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { S3Storage } from '../../src/infrastructure/storage/index.js';
import { EncryptedObjectStorage } from '../../src/infrastructure/storage/encrypted-object-storage.js';
import { createOrganizationKeyProvider } from '../../src/infrastructure/storage/key-management.js';
import { OBJECT_SEGMENT_SIZE } from '../../src/infrastructure/storage/object-format.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  createProjectScenario,
  withAppTenantSession,
} from '../../src/infrastructure/db/testing/project-fixture.js';

const SEG = OBJECT_SEGMENT_SIZE;

// A two-key keyring stands in for the deployment's KEK configuration so the
// rewrap path can rotate 'k1' -> 'k2' entirely inside the test.
const keyring = new Map([
  ['k1', new Uint8Array(32).fill(11)],
  ['k2', new Uint8Array(32).fill(22)],
]);
const resolveKek = (kid: string) => {
  const kek = keyring.get(kid);
  if (!kek) throw new Error('Unknown key id');
  return kek;
};

function plaintext(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) bytes[i] = (i * 31 + 7) % 251;
  return bytes;
}

test('writes and reads a multi-segment object with exact inclusive ranges', async ({
  services,
}) => {
  const raw = new S3Storage({ ...services.s3, region: 'us-east-1' });
  const storage = new EncryptedObjectStorage(raw);
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    await withAppTenantSession(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (tx) => {
        const keys = createOrganizationKeyProvider({
          activeKekKid: 'k1',
          resolveKek,
        });
        const dek = await keys.getOrCreateDek(tx, scenario.orgId);
        expect(dek.dek.length).toBe(32);
        expect(dek.created).toBe(true);
        // Idempotent: second use returns the same material, created=false.
        const again = await keys.getOrCreateDek(tx, scenario.orgId);
        expect(again.created).toBe(false);
        expect(Buffer.from(again.dek)).toEqual(Buffer.from(dek.dek));
        expect(again.dekId).toBe(dek.dekId);

        const objectId = randomUUID();
        const key = `active/${objectId}`;
        const body = plaintext(2 * SEG + 100);
        await storage.writeActive({
          key,
          orgId: scenario.orgId,
          objectId,
          plaintextLength: body.length,
          plaintext: body,
          dekId: dek.dekId,
          dek: dek.dek,
        });
        // The object at rest is not the plaintext.
        const atRest = await raw.get(key);
        expect(atRest.length).toBeGreaterThan(body.length);
        expect(Buffer.from(atRest.subarray(74, 74 + 32))).not.toEqual(
          Buffer.from(body.subarray(0, 32)),
        );

        const full = await storage.readActive({
          key,
          orgId: scenario.orgId,
          objectId,
          dekId: dek.dekId,
          dek: dek.dek,
        });
        expect(Buffer.from(full)).toEqual(Buffer.from(body));

        // Inclusive ranges crossing segment boundaries.
        for (const range of [
          { start: 0, endInclusive: 99 },
          { start: SEG - 50, endInclusive: SEG + 49 },
          { start: SEG, endInclusive: SEG },
          { start: 2 * SEG + 99, endInclusive: 2 * SEG + 99 },
        ]) {
          const slice = await storage.readActive({
            key,
            orgId: scenario.orgId,
            objectId,
            dekId: dek.dekId,
            dek: dek.dek,
            range,
          });
          expect(Buffer.from(slice)).toEqual(
            Buffer.from(body.subarray(range.start, range.endInclusive + 1)),
          );
        }

        // Streaming the full plaintext reassembles every segment.
        const opened = await storage.openActive({
          key,
          orgId: scenario.orgId,
          objectId,
          dekId: dek.dekId,
          dek: dek.dek,
        });
        expect(opened.plaintextLength).toBe(body.length);
        const chunks: Buffer[] = [];
        for await (const chunk of opened.stream)
          chunks.push(Buffer.from(chunk as Uint8Array));
        expect(Buffer.concat(chunks)).toEqual(Buffer.from(body));
      },
    );
  } finally {
    await raw.close();
    await pools.close();
  }
});

test('a range read fetches only the minimum segment span from storage', async ({
  services,
}) => {
  const raw = new S3Storage({ ...services.s3, region: 'us-east-1' });
  const requested: { start: number; endInclusive: number }[] = [];
  const instrumented = new Proxy(raw, {
    get(target, prop, receiver) {
      if (prop !== 'get') {
        const value = Reflect.get(target, prop, receiver);
        // S3Storage methods use private fields: they must stay bound to the
        // real instance or every call fails before reaching storage.
        return typeof value === 'function' ? value.bind(target) : value;
      }
      return (key: string, range?: { start: number; endInclusive: number }) => {
        if (range) requested.push(range);
        return target.get(key, range);
      };
    },
  });
  const storage = new EncryptedObjectStorage(instrumented);
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    await withAppTenantSession(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (tx) => {
        const keys = createOrganizationKeyProvider({
          activeKekKid: 'k1',
          resolveKek,
        });
        const dek = await keys.getOrCreateDek(tx, scenario.orgId);
        const objectId = randomUUID();
        const key = `active/${objectId}`;
        const body = plaintext(3 * SEG);
        await storage.writeActive({
          key,
          orgId: scenario.orgId,
          objectId,
          plaintextLength: body.length,
          plaintext: body,
          dekId: dek.dekId,
          dek: dek.dek,
        });
        requested.length = 0;
        const slice = await storage.readActive({
          key,
          orgId: scenario.orgId,
          objectId,
          dekId: dek.dekId,
          dek: dek.dek,
          range: { start: SEG + 10, endInclusive: SEG + 20 },
        });
        expect(Buffer.from(slice)).toEqual(
          Buffer.from(body.subarray(SEG + 10, SEG + 21)),
        );
        // Exactly two ranged fetches: the 74-byte header probe and one
        // segment-span fetch covering segment 1 only — never the whole
        // object, and never more segments than the range touches.
        expect(requested.length).toBe(2);
        expect(requested[0]).toEqual({ start: 0, endInclusive: 73 });
        const span = SEG + 16; // stored bytes per non-final segment
        const dataFetch = requested[1]!;
        expect(dataFetch.endInclusive - dataFetch.start + 1).toBe(span);
        expect(dataFetch.start).toBe(74 + span); // segment 1's stored offset
      },
    );
  } finally {
    await raw.close();
    await pools.close();
  }
});

test('first-use creates exactly one organization_keys row under concurrency', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const deks = await withAppTenantSession(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (tx) => {
        const keys = createOrganizationKeyProvider({
          activeKekKid: 'k1',
          resolveKek,
        });
        const results = await Promise.all(
          Array.from({ length: 6 }, () =>
            keys.getOrCreateDek(tx, scenario.orgId),
          ),
        );
        const ids = new Set(results.map((r) => r.dekId));
        expect(ids.size).toBe(1);
        return results;
      },
    );
    // Migrator-side assertions run post-commit: a second connection inside
    // the tenant transaction could never see the uncommitted row.
    const rows = await pools.migrator.query(
      'SELECT dek_id, kek_kid, wrapped_dek FROM app.organization_keys WHERE org_id = $1',
      [scenario.orgId],
    );
    expect(rows.rowCount).toBe(1);
    expect(rows.rows[0]!.kek_kid).toBe('k1');
    // The row never carries plaintext key material.
    for (const result of deks)
      expect(
        Buffer.from(rows.rows[0]!.wrapped_dek as Uint8Array).equals(
          Buffer.from(result.dek),
        ),
      ).toBe(false);
  } finally {
    await pools.close();
  }
});

test('rewrap rotates only the wrapping and old ciphertext still decrypts', async ({
  services,
}) => {
  const raw = new S3Storage({ ...services.s3, region: 'us-east-1' });
  const storage = new EncryptedObjectStorage(raw);
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const dek = await withAppTenantSession(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (tx) => {
        const keys = createOrganizationKeyProvider({
          activeKekKid: 'k1',
          resolveKek,
        });
        const dek = await keys.getOrCreateDek(tx, scenario.orgId);
        const objectId = randomUUID();
        const key = `active/${objectId}`;
        const body = plaintext(SEG + 1);
        await storage.writeActive({
          key,
          orgId: scenario.orgId,
          objectId,
          plaintextLength: body.length,
          plaintext: body,
          dekId: dek.dekId,
          dek: dek.dek,
        });
        const rotated = await keys.rewrapAll(tx, scenario.orgId, 'k2');
        expect(rotated).toBe(1);
        // The object header carries no key-encryption-key id: after rewrap the
        // same DEK — now unwrapped under k2 — decrypts the old ciphertext.
        const unwrapped = await keys.getOrCreateDek(tx, scenario.orgId);
        expect(Buffer.from(unwrapped.dek)).toEqual(Buffer.from(dek.dek));
        const full = await storage.readActive({
          key,
          orgId: scenario.orgId,
          objectId,
          dekId: unwrapped.dekId,
          dek: unwrapped.dek,
        });
        expect(Buffer.from(full)).toEqual(Buffer.from(body));
        return dek;
      },
    );
    // Post-commit, the row shows exactly the rotation and nothing else.
    const row = await pools.migrator.query(
      'SELECT kek_kid, dek_id FROM app.organization_keys WHERE org_id = $1',
      [scenario.orgId],
    );
    expect(row.rows[0]!.kek_kid).toBe('k2');
    expect(row.rows[0]!.dek_id).toBe(dek.dekId);
  } finally {
    await raw.close();
    await pools.close();
  }
});

test('destroying the DEK makes reads fail, and a foreign DEK cannot open the object', async ({
  services,
}) => {
  const raw = new S3Storage({ ...services.s3, region: 'us-east-1' });
  const storage = new EncryptedObjectStorage(raw);
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const other = await createProjectScenario(pools);
    await withAppTenantSession(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (tx) => {
        const keys = createOrganizationKeyProvider({
          activeKekKid: 'k1',
          resolveKek,
        });
        const dek = await keys.getOrCreateDek(tx, scenario.orgId);
        const objectId = randomUUID();
        const key = `active/${objectId}`;
        const body = plaintext(SEG + 1);
        await storage.writeActive({
          key,
          orgId: scenario.orgId,
          objectId,
          plaintextLength: body.length,
          plaintext: body,
          dekId: dek.dekId,
          dek: dek.dek,
        });
        // A foreign organization's DEK fails authentication, binding the
        // object to its owning key.
        const foreign = new Uint8Array(32).fill(99);
        await expect(
          storage.readActive({
            key,
            orgId: other.orgId,
            objectId,
            dekId: dek.dekId,
            dek: foreign,
          }),
        ).rejects.toThrow('Encrypted object authentication failed');
        // After destruction the provider no longer hands out the key.
        await keys.destroyDekForTest(tx, scenario.orgId);
        await expect(keys.getOrCreateDek(tx, scenario.orgId)).rejects.toThrow(
          'Organization key material unavailable',
        );
      },
    );
  } finally {
    await raw.close();
    await pools.close();
  }
});
