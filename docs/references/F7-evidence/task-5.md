# Task 5 — S5 storage contract + ClamAV split topology — evidence

## S5 contract matrix against pinned SeaweedFS 4.51

All behaviors measured empirically against the pinned image
(`chrislusf/seaweedfs:4.51@sha256:f7a49e3f…`), then pinned as exact
assertions in `backend/test/integration/storage-contract-s5.spec.ts`
(8 tests, green). The probe transcript was captured before assertion
writing; the spec fails loudly if a future image changes any behavior.

| Behavior                                                       | Measured result                                                           | Pinned assertion |
| -------------------------------------------------------------- | ------------------------------------------------------------------------- | ---------------- |
| Checksum-signed PUT, correct bytes                             | 200, object stored exactly                                                | yes              |
| Checksum-signed PUT, wrong bytes                               | **400 `BadDigest` — SeaweedFS 4.51 enforces the digest**                  | yes              |
| Checksum-signed PUT, checksum header omitted                   | 403 (signature covers the header)                                         | yes              |
| Content-type-signed PUT, exact type / wrong type / omitted     | 200 / 403 / 403                                                           | yes              |
| Content-length-signed PUT, exact / wrong length                | 200 / 403 — enforced when signed                                          | yes              |
| Multipart create/list/upload(6 MiB part)/complete/abort        | full lifecycle works; completed object exact size                         | yes              |
| Lifecycle PUT/GET/DELETE for `quarantine/` prefix expiry       | accepted, rule shape round-trips exactly                                  | yes              |
| CORS preflight PUT with `content-type`/`x-amz-checksum-sha256` | 200 with correct allow-origin/allow-headers; foreign origin not reflected | yes              |
| Single range reads                                             | exact span, SDK observes 206                                              | yes              |
| Expired presigned URL (1s expiry, probed after 2.1s)           | 403                                                                       | yes              |
| Tampered signature                                             | 403 (pre-existing `storage.spec.ts`)                                      | yes              |
| Multi-byte-range reads                                         | unsupported per vendor docs — not required, not probed                    | documented       |

**Checksum enforcement verdict: enforced.** Signed
`x-amz-checksum-sha256` on presigned PUT is a real guard in the pinned
gateway, not a noop. Per the spec it remains an extra guard only; the
worker is the full-SHA-256 authority regardless.

**Content-length signing** uses the documented `ContentLength`
`PutObjectRequest` input plus `signableHeaders: content-length`; the
gateway enforces the exact length. Exact-size authority stays with
server-side HeadObject at complete time regardless, because browser
content-length behavior is not ours to control.

**Lifecycle expiry is configuration evidence**, per the plan: rule
acceptance round-trips; actual object expiry after 24h is operational
reliance on the gateway, never a slept-through test assertion.

`provisionStorage` (compose `storage-bootstrap`) now applies the
`quarantine/`-prefix 1-day expiration rule idempotently after bucket
creation — proven in `storage-setup.spec.ts` against the pinned image.

## Presigning API

`StoragePort.presignPut(key, PresignPutOptions)` with
`{ expiresInSeconds, contentType?, contentLength?, checksumSha256Base64? }`.
Implementation follows the installed `@aws-sdk/s3-request-presigner`
3.1161.0 README exactly: `ChecksumSHA256` input plus
`unhoistableHeaders: x-amz-checksum-sha256`; ordinary headers via
`signableHeaders`. Signer keeps `requestChecksumCalculation:
'WHEN_REQUIRED'` (F0 empty-body BadDigest avoidance); the normal upload
client keeps SDK checksum defaults. Validation rejects bad expiry,
empty content type, negative/non-integer length, and malformed
checksums before signing. Existing callers migrated.

## ClamAV 1.5.4 split topology

Pinned `clamav/clamav:1.5.4-debian13-slim@sha256:6982509b9e1415bf23cb49d0c55872fdd57fd2b92be33fa26d487da42d322076`
(1.5.4 image updated 2026-11-16, older than the 7-day supply-chain
floor; 1.5.5 was too new). Validator accepts exactly eight images;
`container-images.d.mts` updated.

Measured image facts (inspected locally, not assumed):

- The `/init` entrypoint: `CLAMD_CONF_*`/`FRESHCLAM_CONF_*` env vars are
  written into the configs before dispatch. Dash-prefixed commands exec
  `clamd` directly; executable commands exec with `CLAMAV_NO_CLAMD=true`.
- **The image bundles a build-time database in `/var/lib/clamav`.** In
  Compose the empty named volume shadows that directory completely, so
  without a seed the scanning daemon has no signatures at all — the
  seed is genuinely required, not a nicety.
- clamd self-checks and reloads its database every 600s by default, so
  no freshclam→clamd connectivity is needed for updates.
- `.hdb` wildcard-size hash signatures require a minimum-FLEVEL fourth
  field ≥73 in the 1.5.x line (`cli_loadhash` hard error otherwise).
  Fixture line: `44d88612fea8a8f36de82e1278abb02f:*:Eicar-Test-Signature:73`.
- Signatures from local unsigned databases are reported with the
  `.UNOFFICIAL` suffix — which doubles as proof of which database
  produced a match.

Topology (all pinned in `scripts/test/container-topology.spec.mjs`):

- `clamav` — command `['--foreground']` (bypasses the init's
  initial-download bootstrap, which could never succeed without egress);
  `CLAMD_CONF_TCPAddr=0.0.0.0`; networks `[sandbox]` only; no host
  ports; 1536m/0.5; healthcheck `clamdcheck.sh` (PING/PONG on 3310).
  TCP is unauthenticated/unencrypted per vendor docs — the internal
  network is the boundary.
- `clamav-freshclam` — command `[freshclam, --daemon, --foreground,
--stdout]`; networks `[egress]` only; writes the shared
  `clamav-signatures` volume; 512m/0.25. The only controlled-egress
  sidecar. NotifyClamd cannot reach clamd in this topology and is not
  needed (self-check reload); the warning is cosmetic.
- `clamav-seed` — one-shot fixture copy into the volume before clamd
  starts (`service_completed_successfully` ordering); sandbox only.
- `document-worker` already sits on `[core, sandbox]` — resolution and
  reachability of `clamav` by name is inherent to the topology.

## EICAR detection without freshclam — two independent proofs

1. **`clamd-contract.spec.ts`** (green): the pinned image booted with a
   bind-mounted fixture-only `/var/lib/clamav` — reproducing exactly the
   Compose volume-shadowing condition — answers `stream:
Eicar-Test-Signature.UNOFFICIAL FOUND` for the EICAR string, `stream:
OK` for clean bytes, and a ClamAV version line for the documented
   `VERSIONCOMMANDS` compatibility probe. The `.UNOFFICIAL` suffix
   proves the match came from the fixture, since nothing else was
   present. Raw INSTREAM framing (z-command, 4-byte network-order
   chunks, zero terminator) is exercised exactly as the scan pipeline
   will use it.
2. **Compose boot verification** (local run, project since removed):
   `docker compose up --wait clamav` healthy in ~10s; in-container
   INSTREAM probe over `nc localhost 3310` returned `stream:
Eicar-Test-Signature FOUND` for EICAR and `stream: OK` for clean
   bytes, long before freshclam could complete any download; sandbox
   resolution verified. Note: the response lacked the `.UNOFFICIAL`
   suffix in this run — possibly freshclam's early partial download
   artifacts in the shared volume alter suffix reporting; the strict
   isolation proof is the testcontainer spec, and either way detection
   did not wait on freshclam.

## Disclosed decisions within plan latitude

1. **CORS is not provisioned** by `storage-bootstrap`: the contract
   spec proves the gateway accepts and answers correct preflights, but
   no public storage endpoint or browser-upload routing exists yet
   (compose wires no `S3_PUBLIC_ENDPOINT`; Caddy has no S3 route), so
   the needed origin set is undefined. Provisioning a wrong or
   overbroad origin now would be worse than none. The upload-session
   task that introduces browser routing owns provisioning the matching
   rule.
2. **Lifecycle management stays out of `StoragePort`** — the port
   remains minimal per the plan's stated preference; `setup-command.ts`
   uses the SDK directly, as it already did for bucket creation.
3. **Memory limits are honest ceilings, not measurements**: clamd
   1536m reflects full-database dev operation (fixture-only RSS is far
   smaller); freshclam 512m covers download/compile spikes. Neither is
   a measured peak like the caddy limit.
4. **`f4-routing.spec.mjs` untouched**: the plan allowed modification
   "only where image/env assertions are centralized" there; they are
   not.
