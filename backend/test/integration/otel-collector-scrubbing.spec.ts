// F20 task 5 / Review Focus #5: live proof that the real
// opentelemetry-collector-contrib 0.166.0 running infra/otel-collector/
// config.yaml strips every K1/K2 byte out of traces AND metrics while the
// allowlisted K3 dimensions survive to the upstream sink.
import { execFile } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';

const execFileAsync = promisify(execFile);
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));

async function docker(args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('docker', args, {
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout.toString().trim();
}

const CANARIES = [
  'K1_CONTRACT_SECRET_CLAUSE',
  'Bearer sk-live-secret-999',
  'counsel@lawfirm.id',
  'SELECT * FROM secret',
  // F11 S16: web research traffic — queries and result/page URLs are
  // conversation content but never cross into telemetry. Shaped exactly
  // like real webresearch tool traffic so the negative scan is meaningful.
  'WEBQUERY_CANARY uu pdp pasal 26 sanksi',
  'https://peraturan.go.id/WEBURL_CANARY/uu-27-2022',
  'peraturan.bpk.go.id/WEBHOST_CANARY',
  // F12 S16: delegated task text and returned briefs are K1 conversation
  // content even though delegation ids/statuses are safe metadata.
  'SUBAGENT_TASK_CANARY compare hidden termination clauses',
  'SUBAGENT_BRIEF_CANARY confidential partial finding',
];
const FORBIDDEN_KEYS = [
  'prompt',
  'document.content',
  'authorization',
  'cookie',
  'email',
  'db.statement',
  'exception.message',
  'exception.stacktrace',
  'host.name',
  'user.email',
];

test(
  'the real collector strips K1/K2 canaries from traces and metrics while K3 survives',
  { timeout: 240000 },
  async () => {
    const container = `lexon-f20-otel-${process.pid}`;
    const captured: string[] = [];
    const sink: Server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk) => chunks.push(chunk));
      request.on('end', () => {
        // The otlphttp exporter speaks gzip-compressed protobuf. String
        // attribute keys and values are contiguous UTF-8 inside the protobuf
        // wire format, so canary scanning over the inflated bytes is a sound
        // K1/K2 proof without a protobuf decoder.
        let body = Buffer.concat(chunks);
        if (body.length > 2 && body[0] === 0x1f && body[1] === 0x8b)
          body = gunzipSync(body);
        captured.push(body.toString('utf8'));
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end('{}');
      });
    });
    try {
      await new Promise<void>((resolve) => sink.listen(0, '0.0.0.0', resolve));
      const sinkPort = (sink.address() as AddressInfo).port;

      const imagesEnv = await readFile(
        join(repoRoot, 'config/container-images.env'),
        'utf8',
      );
      const image = imagesEnv
        .match(/^OTEL_COLLECTOR_IMAGE=(.+)$/m)?.[1]
        ?.trim();
      if (!image) throw new Error('OTEL_COLLECTOR_IMAGE pin missing');

      await docker([
        'run',
        '-d',
        '--name',
        container,
        '--add-host',
        'host.docker.internal:host-gateway',
        '-p',
        '127.0.0.1:0:4318',
        '-e',
        `OTEL_EXPORTER_OTLP_ENDPOINT=http://host.docker.internal:${sinkPort}`,
        '-v',
        `${join(repoRoot, 'infra/otel-collector/config.yaml')}:/etc/otelcol-contrib/config.yaml:ro`,
        image,
      ]);
      const portLine = await docker(['port', container, '4318/tcp']);
      const collectorPort = Number(portLine.match(/:(\d+)/)?.[1]);
      if (!collectorPort) throw new Error('collector port missing');

      // Wait for the collector to accept OTLP posts.
      const deadline = Date.now() + 60000;
      for (;;) {
        const ready = await fetch(
          `http://127.0.0.1:${collectorPort}/v1/traces`,
          { method: 'POST', body: '{}' },
        )
          .then(() => true)
          .catch(() => false);
        if (ready) break;
        if (Date.now() > deadline) throw new Error('collector never came up');
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }

      const canaryValue = CANARIES.join(' ');
      const attr = (key: string, value: string) => ({
        key,
        value: { stringValue: value },
      });
      const tracePayload = {
        resourceSpans: [
          {
            resource: {
              attributes: [
                attr('service.name', 'lexon-test'),
                attr('host.name', canaryValue),
                attr('user.email', 'counsel@lawfirm.id'),
              ],
            },
            scopeSpans: [
              {
                spans: [
                  {
                    traceId: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
                    spanId: '1122334455667788',
                    name: 'ai.run',
                    kind: 1,
                    startTimeUnixNano: '1700000000000000000',
                    endTimeUnixNano: '1700000001000000000',
                    attributes: [
                      attr('runId', '0a67b4f0-1234-4abc-9def-0123456789ab'),
                      attr('prompt', `K1_CONTRACT_SECRET_CLAUSE`),
                      attr('document.content', 'K1_CONTRACT_SECRET_CLAUSE'),
                      attr('authorization', 'Bearer sk-live-secret-999'),
                      attr('cookie', 'session=K1_CONTRACT_SECRET_CLAUSE'),
                      attr('email', 'counsel@lawfirm.id'),
                      attr('db.statement', 'SELECT * FROM secret'),
                      attr('status', 'succeeded'),
                    ],
                    status: {
                      code: 2,
                      message: 'K1_CONTRACT_SECRET_CLAUSE happened',
                    },
                    events: [
                      {
                        timeUnixNano: '1700000000500000000',
                        name: 'exception K1_CONTRACT_SECRET_CLAUSE',
                        attributes: [
                          attr(
                            'exception.message',
                            'K1_CONTRACT_SECRET_CLAUSE',
                          ),
                          attr(
                            'exception.stacktrace',
                            'Bearer sk-live-secret-999\nSELECT * FROM secret',
                          ),
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      };
      const metricPayload = {
        resourceMetrics: [
          {
            resource: {
              attributes: [
                attr('service.name', 'lexon-test'),
                attr('host.name', 'K1_CONTRACT_SECRET_CLAUSE'),
              ],
            },
            scopeMetrics: [
              {
                metrics: [
                  {
                    name: 'lexon.queue.latency_ms',
                    histogram: {
                      dataPoints: [
                        {
                          attributes: [
                            attr('queue.name', 'ai-interactive'),
                            attr('pipeline.stage', 'ocr'),
                            attr('valkey.prefix', 'bull:'),
                            attr('prompt', 'K1_CONTRACT_SECRET_CLAUSE'),
                            attr('email', 'counsel@lawfirm.id'),
                          ],
                          startTimeUnixNano: '1700000000000000000',
                          timeUnixNano: '1700000001000000000',
                          count: '1',
                          sum: 42,
                        },
                      ],
                    },
                  },
                ],
              },
            ],
          },
        ],
      };
      for (const [path, payload] of [
        ['/v1/traces', tracePayload],
        ['/v1/metrics', metricPayload],
      ] as const) {
        const response = await fetch(
          `http://127.0.0.1:${collectorPort}${path}`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          },
        );
        expect(response.status).toBeLessThan(300);
      }

      // Wait until both payloads reach the capture sink.
      const captureDeadline = Date.now() + 30000;
      for (;;) {
        const raw = captured.join('\n');
        if (raw.includes('lexon.queue.latency_ms') && raw.includes('ai.run'))
          break;
        if (Date.now() > captureDeadline)
          throw new Error('capture sink never received both signals');
        await new Promise((resolve) => setTimeout(resolve, 500));
      }

      const raw = captured.join('\n');
      // K3 dimensions survive.
      for (const k3 of [
        'service.name',
        'lexon-test',
        'runId',
        'queue.name',
        'ai-interactive',
        'pipeline.stage',
        'valkey.prefix',
      ])
        expect(raw).toContain(k3);
      // Zero forbidden attribute keys survive.
      for (const key of FORBIDDEN_KEYS) expect(raw).not.toContain(`"${key}"`);
      // Zero canary bytes survive anywhere in the captured payloads.
      for (const canary of CANARIES) expect(raw).not.toContain(canary);
    } finally {
      await docker(['rm', '-f', container]).catch(() => undefined);
      await new Promise<void>((resolve) => sink.close(() => resolve()));
    }
  },
);
