# LibreOffice conversion sandbox

This directory builds the locally pinned `libreoffice-sandbox` image used by the
F7.1 conversion pipeline. The image is intentionally small and boring:

- `debian:trixie-slim` by manifest-list digest through `DEBIAN_IMAGE` in
  `config/container-images.env`;
- exact Debian package pins in `Dockerfile` — currently LibreOffice Writer/Core
  `4:26.8.3.1-0+deb13u1` from `trixie-security`;
- the full Debian `python3` stdlib package chain (not `python3-minimal`, which
  lacks `http.server`);
- the metric-compatible Carlito and Caladea fonts plus Liberation fonts;
- a non-root `sandbox` user and the stdlib-only `converter.py` HTTP wrapper.

The service has no production host port. It listens only for sandbox-network
clients, writes only below `/work`, and runs with a read-only root filesystem.
The integration test uses a disposable dual-homed byte-forwarding client solely
so the host-side test can act as a sandbox-network client.

## Bumping the trixie security pin

LibreOffice security updates normally arrive as a new `deb13uN` apt revision.
Treat every bump as a supply-chain change, not as a routine rebuild.

1. **Resolve the base-image digest.** Pick the current multi-architecture
   manifest-list digest for `debian:trixie-slim`, for example with:

   ```sh
   docker buildx imagetools inspect debian:trixie-slim
   ```

   Update `DEBIAN_IMAGE` in `config/container-images.env` as
   `debian:trixie-slim@sha256:<64 lowercase hex>`. Do not pin an
   architecture-specific image digest unless the project deliberately drops
   multi-architecture support.

2. **Inspect candidate packages inside that exact base.** Run a throwaway
   container from the new digest, execute `apt-get update`, and inspect:

   ```sh
   apt-cache policy libreoffice-core libreoffice-writer \
     fonts-liberation fonts-crosextra-carlito fonts-crosextra-caladea python3
   apt-get install --simulate --no-install-recommends \
     libreoffice-core libreoffice-writer fonts-liberation \
     fonts-crosextra-carlito fonts-crosextra-caladea python3
   ```

   Choose the current `trixie-security` candidate for LibreOffice. Confirm that
   the simulation resolves every LibreOffice binary component used by the
   installation (`libreoffice-common`, `libreoffice-core`,
   `libreoffice-base-core`, `libreoffice-writer`, the Writer uiconfig package,
   and `fonts-opensymbol`) at the same upstream/security version. Record the
   exact versions of the direct pins; do not replace exact pins with wildcards.

3. **Update `Dockerfile`.** Edit the exact `apt-get install` pins. Keep
   `--no-install-recommends`, the non-root user creation, and the cache-mount
   shape intact. If the pin is not yet present on every supported apt mirror or
   architecture, the build must fail; do not weaken the pin to make it pass.

4. **Rebuild without changing anything else:**

   ```sh
   DEBIAN_IMAGE=$(sed -n 's/^DEBIAN_IMAGE=//p' config/container-images.env)
   docker build \
     --build-arg DEBIAN_IMAGE="$DEBIAN_IMAGE" \
     -t lexon-e2e-libreoffice-sandbox-pin-check \
     infra/libreoffice-sandbox
   ```

   Do not prune Docker state as part of the bump.

5. **Run the focused guards:**

   ```sh
   node --test scripts/test/container-topology.spec.mjs \
     scripts/test/supply-chain.spec.mjs
   cd backend
   pnpm vitest run --config vitest.integration.config.ts \
     test/integration/libreoffice-sandbox.spec.ts
   ```

   The integration spec is the required behavioral proof. It covers the
   no-network boundary (no external IP or DNS egress while sandbox peers
   resolve), DOC and DOCX conversion, metric font substitution with extractable
   text, Content-Length rejection, bounded-wait `503`, health, timeout kill, and
   recovery of the next conversion.

6. **Record evidence** in `docs/references/F7.1-acceptance.md`: date, host
   architecture, base manifest-list digest, direct apt pin versions, resolved
   LibreOffice component versions, build result, and test results. If a test
   cannot run locally, record the exact blocker rather than silently omitting
   the evidence.

7. Run the normal repository gates (`pnpm format:check`, `pnpm lint`,
   `pnpm typecheck`) before committing the pin bump.

## Debugging notes

- `python3-minimal` is not sufficient: it does not provide the stdlib `http`
  package required by `converter.py`.
- Publishing a host port directly from a container attached only to Docker's
  internal `sandbox` network does not provide a usable test ingress. That is a
  test-harness constraint, not a reason to weaken the production network
  posture.
- `SANDBOX_KILL_TIMEOUT_MS` must remain shorter than the future Document Worker
  client timeout; the wrapper must answer `504` itself rather than relying on a
  client abort.
