# Observability runbook

All telemetry is K3-only by construction: no document content, prompts,
user identifiers, or free-text error messages may ever leave the host.
This runbook covers the pipeline, its verification, and leak triage.

## 1. Architecture

```
runtimes (api/ai-worker/document-worker/dispatcher/frontend)
   │  OTLP traces+metrics (grpc/http)
   ▼
otel-collector  ── transform/k3_allowlist ──▶ upstream OTLP endpoint
   (infra/otel-collector/config.yaml)

backend/frontend error clients
   │  scrubbed Sentry envelopes (K3-only, no messages)
   ▼
POST /api/telemetry/sentry-tunnel  ──▶  sentry-relay (managed mode)
   strict allowlist, no cookies             scrubs again with
                                            infra/sentry-relay/pii-policy.json
```

## 2. OTel Collector

- Config: `infra/otel-collector/config.yaml` running the pinned
  `otel/opentelemetry-collector-contrib:0.166.0` image.
- Fail-closed K3 attribute allowlist (`error_mode: propagate`): resource,
  span, and datapoint attributes are reduced to an enum allowlist and
  truncated to 128 chars; `span.status.message` is cleared; span events
  are stripped entirely. There is no logs pipeline.
- Memory limiter 192/48 MiB; batch 2 s / 256.
- The export destination is `OTEL_EXPORTER_OTLP_ENDPOINT`; health is on
  port 13133 inside the container network only.

## 3. Operational metrics (`LEX-ARC-001 §7.1`)

Backend runtimes emit these low-cardinality instruments:

| Metric                                  | Type          | Meaning                                           |
| --------------------------------------- | ------------- | ------------------------------------------------- |
| `lexon.queue.latency_ms`                | histogram     | job wait time per `queue.name`                    |
| `lexon.document.stage.duration_ms`      | histogram     | duration per `pipeline.stage`                     |
| `lexon.document.failure_total`          | counter       | failures per stage + safe enum reason             |
| `lexon.valkey.prefix_memory_bytes`      | gauge         | bytes per key prefix (`bull:`/`run:`/`rl:`)       |
| `lexon.valkey.memory_utilization_ratio` | gauge         | used / maxmemory                                  |
| `lexon.valkey.memory_alarm`             | gauge         | **1 when utilization >= 70%** — page the operator |
| `lexon.sse.active_connections`          | updowncounter | live SSE connections                              |
| `lexon.outbox.oldest_pending_age_ms`    | gauge         | outbox backlog age                                |

The 70% Valkey memory alarm is the primary capacity signal: investigate
queue backlogs and key-prefix growth before the eviction policy engages.

## 4. Sentry Relay & tunnel

- `infra/sentry-relay/config.yml` runs the pinned Relay image in
  `managed` mode with the operator-provisioned `sentry_relay_credentials`
  keypair. On first boot Relay self-registers with the upstream
  (challenge/response against `/api/0/relays/register/*`); the keypair
  persists as the Docker secret file, not in a writable container config
  volume.
- Apply `infra/sentry-relay/pii-policy.json` in the Sentry organization
  or project settings (Security & Privacy → Advanced Data Scrubbing).
  The policy scrubs sensitive fields (prompts, document text/content,
  chunks, authorization, cookies, tokens, KEK/DEK material, emails) plus
  pattern rules for Bearer tokens, JWTs, emails, Indonesian NIK/NPWP
  numbers, and K1 key=value fragments across `$message`, `$string`, and
  `$object`.
- Backend and frontend error clients never talk to Sentry directly: they
  post allowlist-scrubbed envelopes (Approach D1 — no messages, locals,
  breadcrumbs, request, or user data) to
  `POST /api/telemetry/sentry-tunnel`, which validates the envelope header
  DSN against `SENTRY_TUNNEL_ALLOWED_DSNS`, enforces body size/rate
  limits, strips all browser headers, and forwards to the relay.
- Configuration verification:
  - unset/empty allowlist → tunnel answers `503`,
  - foreign or spoofed DSN host → `403`, zero upstream traffic,
  - valid envelope → `202` and the relay forwards upstream.

## 5. Dashboards & alerts

At minimum wire alerts on:

- `lexon.valkey.memory_alarm` — any value of 1 (the 70% threshold),
- `lexon.outbox.oldest_pending_age_ms` sustained growth,
- `lexon.document.failure_total` rate spikes per stage,
- absent metrics from any runtime for > 5 minutes (pipeline outage).

## 6. K1 leak triage procedure

If K1/K2 content is ever suspected in telemetry:

1. **Contain**: stop the exporter (remove `OTEL_EXPORTER_OTLP_ENDPOINT`)
   or scale the relay to zero. Telemetry is fail-safe — runtimes keep
   working without it.
2. **Identify the layer**: the live scrubbing tests
   (`backend/test/integration/otel-collector-scrubbing.spec.ts` and
   `backend/test/integration/sentry-relay-scrubbing.spec.ts`) prove what
   the pipeline strips. Reproduce the suspected payload shape in a test
   before touching production config.
3. **Classify**: if the leak is a missing allowlist/pii-rule gap, extend
   `infra/otel-collector/config.yaml` or
   `infra/sentry-relay/pii-policy.json` — never the inverse (never widen
   what may pass).
4. **Purge upstream**: request deletion of the affected upstream
   events/metrics window from the provider; rotate any credential that
   appeared.
5. **Verify**: rerun both scrubbing integration tests and confirm zero
   canary bytes; only then re-enable export.
