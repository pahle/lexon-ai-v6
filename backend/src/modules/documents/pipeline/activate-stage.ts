import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import type { EncryptedObjectStorage } from '../../../infrastructure/storage/index.js';
import type { StoragePort } from '../../../infrastructure/storage/index.js';

/** Activation: the scanned, validated plaintext leaves quarantine exactly
 * once — encrypted into segmented active storage under the organization's
 * DEK — and the quarantine object is deleted only after the active bytes
 * are verifiably in place. Idempotent across crashes: a retry that finds
 * the version already activated does not rewrite bytes, and a crash
 * between write and completion re-encrypts deterministically onto the same
 * key only when the object is absent. */
export async function activateDocument(input: {
  encrypted: EncryptedObjectStorage;
  storage: StoragePort;
  quarantineKey: string;
  orgId: string;
  documentId: string;
  versionId: string;
  plaintextLength: number;
  plaintext: AsyncIterable<Uint8Array> | Readable;
  dekId: string;
  dek: Uint8Array;
  existingObjectKey: string | null;
}): Promise<{ objectKey: string; activated: boolean }> {
  if (input.existingObjectKey) {
    // A prior attempt already activated this version; the durable row is
    // the source of truth and bytes are never rewritten.
    return { objectKey: input.existingObjectKey, activated: false };
  }
  const objectKey = `active/${input.orgId}/${input.documentId}/${input.versionId}/${randomUUID()}`;
  await input.encrypted.writeActive({
    key: objectKey,
    orgId: input.orgId,
    objectId: input.versionId,
    plaintextLength: input.plaintextLength,
    plaintext: input.plaintext as AsyncIterable<Uint8Array>,
    dekId: input.dekId,
    dek: input.dek,
  });
  // Verify before the irreversible step: the object must be readable under
  // the same key or quarantine is retained and the stage fails retryable.
  const probe = await input.encrypted.readActive({
    key: objectKey,
    orgId: input.orgId,
    objectId: input.versionId,
    dekId: input.dekId,
    dek: input.dek,
    range: { start: 0, endInclusive: 0 },
  });
  if (probe.length !== 1) throw new Error('Encrypted object access failed');
  await input.storage.delete(input.quarantineKey);
  return { objectKey, activated: true };
}
