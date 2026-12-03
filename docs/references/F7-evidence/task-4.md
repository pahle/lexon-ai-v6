# Task 4 evidence — segmented object encryption, organization keys, range reads

F7 plan task 4: LXONDOC1 segmented encrypted objects, the organization key
provider, and minimum-span range reads.

## Format (backend/src/infrastructure/storage/object-format.ts)

74-byte canonical header: magic `LXONDOC1` (8) || u16BE version 1 ||
16-byte dekId || 16-byte objectId || 12-byte random base nonce ||
u32BE segment size 65536 || u64BE plaintext length || u32BE segment count
|| u32BE header length 74. Per-segment nonce = base nonce with the final
four bytes XORed by the big-endian segment index — uniqueness is
structural, never manufactured. AAD = full header || u32BE index ||
one-byte final flag; 16-byte GCM tag per segment.

Unit coverage (12/12, backend/test/unit/object-format.spec.ts): round trip;
nonce uniqueness at indexes 0/1/2^32-1 and across objects; out-of-range
indexes rejected rather than nonce-reused; truncation of the final segment,
segment swaps, header field edits (dekId/objectId/nonce/lengths/count),
ciphertext and tag bit flips all fail authentication; malformed
lengths/counts rejected before decryption; no plaintext in errors. RED
proven honestly: module missing, then red assertions drove the u32
segment-count cap fix (count travels in a u32 field — at most 2^32-1
segments, and the nonce space caps there regardless).

## Encrypted storage (encrypted-object-storage.ts)

writeActive buffers, validates the declared length, segments, one put.
readActive without a range is one full get; with a range it performs
exactly two fetches — the 74-byte header probe and the single contiguous
span covering the segments the range touches — never the whole object,
never more segments than the range spans. openActive streams one segment
at a time through ranged gets, so plaintext memory is segment-bounded
regardless of object size. The header's dekId/objectId are compared
against the caller's binding before any decryption (a cross-object or
cross-key swap fails before GCM even runs).

Integration coverage (5/5, backend/test/integration/encrypted-storage.spec.ts):
multi-segment round trip with exact inclusive ranges crossing segment
boundaries and full-stream reassembly; minimum-span proof through a
Proxy-instrumented StoragePort (exactly two ranged fetches: `{0,73}` then
exactly one segment span at the right stored offset); concurrent first-use
converges on exactly one organization_keys row; rewrap rotates only
kek_kid/wrapped_dek and the pre-rotation ciphertext still decrypts —
proving the object header/AAD carries no kek_kid; DEK destruction makes
the provider refuse, and a foreign DEK fails authentication.

RED honesty note: the integration spec's first run already had the
implementation present (the modules were written while the harness
installed), so its RED is the compile-time missing-module failure of the
first attempted run rather than a runtime red. The format unit spec is the
honest RED/GREEN artifact; integration behavior was additionally validated
against independent failure modes (test-harness bugs surfaced and were
fixed in the spec, not the implementation: unbound proxy methods on
private-field storage, migrator visibility inside the uncommitted tenant
transaction).

## Key management (key-management.ts)

wrapped_dek = 12-byte random nonce || AES-256-GCM ciphertext || 16-byte
tag, AAD = orgId || dekId as raw uuid bytes — rows cannot be swapped
across organizations or key generations. Plaintext DEKs never touch the
database, logs, or errors. Rewrap touches exactly kek_kid and wrapped_dek;
the DEK id is immutable, which is what makes rotation independent of the
ciphertext at rest.

## Migration 0054_organization_keys_app

organization_keys gains the narrow lexon_app path the provider needs, in
the shape the reviewer required after catching the first cut's UPDATE
grant. The load-bearing discovery: migration 0000's `ALTER DEFAULT
PRIVILEGES` grants SELECT/INSERT/UPDATE/DELETE on every table
lexon_migrator creates, so the ethical wall in this codebase has always
been RLS — never grants — and a missing-policy UPDATE fails _vacuously_
(zero rows), not loudly. For key material that is not good enough: a
tenant-context defect writing UPDATE would crypto-shred the organization
behind a vacuous success. The migration therefore REVOKEs UPDATE and
DELETE at the grant layer — probes now fail loudly with SQLSTATE 42501,
proven by the integration refusal test (each probe in its own transaction:
postgres aborts the transaction on the first error, which would mask the
second refusal) — and adds org-bound SELECT/INSERT RLS policies in the
established `NULLIF(current_setting('app.org_id',true),'')::uuid` shape.
Rewrap and destruction move off the app role entirely: they run through
the migrator/ops connection as operator operations
(`OrganizationKeyOpsConnection`), which the rewrap/destroy integration
tests exercise post-commit across two sessions. No redundant GRANT
statements: SELECT/INSERT already arrive through default privileges, so
the migration is purely subtractive plus policies, and the rewind link is
its exact inverse — re-grant the revoked pair, drop the policies —
restoring the precise post-0053 state for the upgrade-test replay.
revertDocuments0053ForUpgradeTest calls the 0054 revert first (chain
0051 → 0052 → 0053 → 0054 preserved newest-to-oldest).

**Numbering disclosure:** the deletion migration had been informally
pencilled in as 0054 during task 3. The key access path is impossible
without a schema change and task 4 is now, so this migration took 0054;
the deletion migration renumbers to the next free index when its task
arrives. Flagged in the implementer report for reviewer veto.

## Configuration

DOCUMENT_OBJECT_KEK (base64, exactly 32 bytes decoded) and
DOCUMENT_OBJECT_KEK_KID are required for api and document-worker — the
only runtimes that touch document objects — with no default secret.
docker-compose carries them through a dedicated x-document-keys-env anchor
on exactly those two services; the e2e harness generates an ephemeral
per-run key; .env.example documents generation without a real secret.
Unit coverage 4/4 (document-object-keys-config.spec.ts) plus the
runtime-config fixture update (21/21).

## search-benchmark red-run record (standing F6 policy)

One red run on head 41272cca (run 47196995033, non-blocking — no search
surface in this diff): stem p95 1178.3 ms FAIL, partial p95 1159.5 ms
FAIL, article p95 1169.8 ms FAIL, noMatch p95 940.5 ms warning-PASS
against the 1000 ms blocking limit. Same organic-congestion signature
documented in task-3.md: uniform elevation across every class with
noMatch nearly passing, versus the green baseline p95 band of roughly
600-830 ms. No query-plan or code path in this diff touches search.
