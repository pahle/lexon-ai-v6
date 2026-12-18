import { createServer } from 'node:net';
import { chmod, rm } from 'node:fs/promises';
import Redis from 'ioredis';
import { Client } from 'pg';
import { NestFactory } from '@nestjs/core';
import { loadRuntimeConfig } from '../../dist/config/runtime-config.js';
import { AiWorkerRootModule } from '../../dist/entrypoints/ai-worker/root.module.js';
import { MODEL_GATEWAY } from '../../dist/infrastructure/ai/ai.module.js';
import { OperationExpirySweep } from '../../dist/modules/chat/index.js';

const socketPath = '/run/lexon/health/chat-proof.sock';
const config = loadRuntimeConfig('ai-worker', process.env);
// Harness-only model-call timeout override. Scripted [runtime-proof:hold]
// runs stay open from createRun to close-runs — k6 setup plus the 32s
// plateau can outlast the 60s product default, which would terminalize the
// held run mid-plateau and close its streams 'normal'. The value arrives
// from compose.chat-load.yml; validate hard because Number.parseInt-style
// leniency would turn a bad value into NaN and fire every call immediately.
{
  const raw = process.env.LEXON_MODEL_CALL_TIMEOUT_MS;
  if (raw !== undefined && raw !== '') {
    const parsed = Number(raw);
    if (!Number.isSafeInteger(parsed) || parsed < 1000 || parsed > 600_000)
      throw new Error(
        `LEXON_MODEL_CALL_TIMEOUT_MS must be an integer in 1000..600000, got ${JSON.stringify(raw)}`,
      );
    config.chat.modelCallTimeoutMs = parsed;
  }
}
const streamInspector = new Redis(config.valkey.streamsUrl, {
  lazyConnect: true,
  enableOfflineQueue: false,
  maxRetriesPerRequest: 0,
  autoResendUnfulfilledCommands: false,
  retryStrategy: () => null,
  connectTimeout: 500,
  commandTimeout: 500,
});
streamInspector.on('error', () => undefined);
await streamInspector.connect();
const runs = new Map();
const retryCounts = new Map();
const inputShapes = new Map();
const publicationSamples = [];
const composePublicationDeadlineMs = 2_000;
let observedRunStreams;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const { RunStreams } =
  await import('../../dist/infrastructure/queue/run-streams.js');
const publishWithCursor = RunStreams.prototype.publishWithCursor;
RunStreams.prototype.publishWithCursor = async function (claim, event) {
  const started = performance.now();
  try {
    const result = await publishWithCursor.call(this, claim, event);
    publicationSamples.push({
      runId: claim?.runId,
      type: event?.type,
      status: result.status,
      durationMs: Math.round((performance.now() - started) * 100) / 100,
      generation: result.generation,
      ...(result.eventId ? { eventId: result.eventId } : {}),
    });
    if (publicationSamples.length > 256)
      publicationSamples.splice(0, publicationSamples.length - 256);
    return result;
  } catch (error) {
    publicationSamples.push({
      runId: claim?.runId,
      type: event?.type,
      status: 'thrown',
      durationMs: Math.round((performance.now() - started) * 100) / 100,
      error: error instanceof Error ? error.name : 'Error',
    });
    if (publicationSamples.length > 256)
      publicationSamples.splice(0, publicationSamples.length - 256);
    throw error;
  }
};

const recover = RunStreams.prototype.recover;
RunStreams.prototype.recover = async function (claim, event) {
  const started = performance.now();
  try {
    const status = await recover.call(this, claim, event);
    publicationSamples.push({
      runId: claim?.runId,
      type: event?.type,
      status,
      durationMs: Math.round((performance.now() - started) * 100) / 100,
    });
    if (publicationSamples.length > 256)
      publicationSamples.splice(0, publicationSamples.length - 256);
    return status;
  } catch (error) {
    publicationSamples.push({
      runId: claim?.runId,
      type: event?.type,
      status: 'thrown',
      durationMs: Math.round((performance.now() - started) * 100) / 100,
      error: error instanceof Error ? error.name : 'Error',
    });
    if (publicationSamples.length > 256)
      publicationSamples.splice(0, publicationSamples.length - 256);
    throw error;
  }
};

async function readTenantChatTree(chatId, tenant) {
  if (
    !tenant ||
    !uuidPattern.test(tenant.orgId) ||
    !uuidPattern.test(tenant.userId) ||
    !Array.isArray(tenant.expected) ||
    tenant.expected.length > 128 ||
    tenant.expected.some(
      (message) =>
        !message ||
        !uuidPattern.test(message.id) ||
        !['user', 'assistant'].includes(message.role) ||
        typeof message.text !== 'string' ||
        message.text.length > 16_384,
    )
  )
    throw new Error('invalid tenant tree read');
  const database = new Client({ connectionString: config.database.appUrl });
  await database.connect();
  try {
    await database.query('BEGIN');
    await database.query(
      "SELECT set_config('app.org_id', $1, true), set_config('app.user_id', $2, true)",
      [tenant.orgId, tenant.userId],
    );
    const result = await database.query(
      `SELECT chat.viewed_leaf_id AS "viewedLeafId",
        COALESCE(jsonb_agg(jsonb_build_object(
          'id', message.id,
          'parentId', message.parent_message_id,
          'role', message.role,
          'status', run.status,
          'textMatches', CASE
            WHEN message.role='user'
              THEN message.user_text IS NOT DISTINCT FROM expected.expected_text
            WHEN message.role='assistant'
              THEN run.final_output IS NOT DISTINCT FROM expected.expected_text
            ELSE false
          END
        ) ORDER BY message.created_at,message.id)
          FILTER (WHERE message.id IS NOT NULL), '[]'::jsonb) AS messages
       FROM app.chats chat
       LEFT JOIN app.chat_messages message
         ON message.org_id=chat.org_id AND message.chat_id=chat.id
       LEFT JOIN app.ai_runs run
         ON run.org_id=message.org_id AND run.id=message.run_id
       LEFT JOIN jsonb_to_recordset($4::jsonb)
         AS expected(id uuid, role text, expected_text text)
         ON expected.id=message.id AND expected.role=message.role
       WHERE chat.org_id=$1 AND chat.owner_user_id=$2 AND chat.id=$3
         AND chat.deleted_at IS NULL
       GROUP BY chat.viewed_leaf_id`,
      [
        tenant.orgId,
        tenant.userId,
        chatId,
        JSON.stringify(
          tenant.expected.map(({ id, role, text }) => ({
            id,
            role,
            expected_text: text,
          })),
        ),
      ],
    );
    await database.query('ROLLBACK');
    return result.rows[0] ?? null;
  } finally {
    await database.end();
  }
}

async function readRunStreamState(runId, tenant) {
  if (
    !tenant ||
    !uuidPattern.test(tenant.orgId) ||
    !uuidPattern.test(tenant.userId)
  )
    throw new Error('invalid tenant stream-state read');
  const database = new Client({ connectionString: config.database.appUrl });
  await database.connect();
  try {
    await database.query('BEGIN');
    await database.query(
      "SELECT set_config('app.org_id', $1, true), set_config('app.user_id', $2, true)",
      [tenant.orgId, tenant.userId],
    );
    const result = await database.query(
      `SELECT run.status::text AS "runStatus",
        run.stream_generation::text AS "streamGeneration",
        run.stream_snapshot_generation::text AS "streamSnapshotGeneration",
        run.stream_event_id AS "streamEventId",
        run.stream_attempt_id::text AS "streamAttemptId",
        run.stream_revision AS "streamRevision",
        run.stream_resumable AS "streamResumable",
        octet_length(run.partial_output)::integer AS "partialOutputLength",
        COALESCE(octet_length(run.final_output), 0)::integer AS "finalOutputLength",
        (SELECT jsonb_build_object(
          'streamGeneration', checkpoint.stream_generation::text,
          'streamEventId', checkpoint.stream_event_id,
          'streamRevision', checkpoint.stream_revision,
          'streamResumable', checkpoint.stream_resumable,
          'textLength', octet_length(checkpoint.text)
        )
         FROM app.ai_checkpoints checkpoint
         WHERE checkpoint.org_id=run.org_id AND checkpoint.run_id=run.id
         ORDER BY checkpoint.created_at DESC,checkpoint.id DESC
         LIMIT 1) AS checkpoint
       FROM app.ai_runs run
       WHERE run.org_id=$1 AND run.id=$2 AND run.initiating_user_id=$3`,
      [tenant.orgId, runId, tenant.userId],
    );
    await database.query('ROLLBACK');
    return result.rows[0] ?? null;
  } finally {
    await database.end();
  }
}

function contentShape(content) {
  if (Array.isArray(content))
    return {
      type: 'array',
      partTypes: content.map((part) =>
        part &&
        typeof part === 'object' &&
        'type' in part &&
        typeof part.type === 'string'
          ? part.type
          : typeof part,
      ),
      textLengths: content.flatMap((part) =>
        part &&
        typeof part === 'object' &&
        'text' in part &&
        typeof part.text === 'string'
          ? [part.text.length]
          : [],
      ),
    };
  if (content && typeof content === 'object')
    return { type: 'object', keys: Object.keys(content).slice(0, 16) };
  return {
    type: typeof content,
    ...(typeof content === 'string' ? { textLength: content.length } : {}),
  };
}

function latestPrompt(input) {
  const message = [...input.messages]
    .reverse()
    .find((entry) => entry.role === 'user');
  return typeof message?.content === 'string' ? message.content : '';
}

// F8 task 8 scripted retrieval scenarios. The prompts are exact and unique
// per worker process because the gateway counts generations by prompt string;
// the natural-copy variants keep visual captures free of harness tokens while
// the bracketed forms make functional specs explicit. Only the model is
// scripted — search_documents below is the production read tool, executed by
// the real worker against the compose Postgres retrieval function.
const F8_NATURAL_SCENARIOS = [
  {
    mode: 'verified',
    prompts: ['What does the agreement say about the indemnification ceiling?'],
    query: 'indemnification ceiling survives termination',
  },
  {
    mode: 'verified',
    prompts: ['Apa syarat pengalihan kerja dalam perjanjian ini?'],
    query: 'klausul pengalihan kerja memerlukan persetujuan tertulis',
  },
  {
    mode: 'hallucinated',
    prompts: ['Summarize the payment protection in the agreement.'],
    query: 'indemnification ceiling survives termination',
  },
  {
    mode: 'ocr',
    prompts: ['What text appears in the scanned declaration?'],
    query: 'we the people',
  },
  {
    mode: 'zero',
    prompts: ['Does the agreement have a force majeure clause?'],
    query: 'force majeure keadaan memaksa',
  },
  {
    mode: 'multiple',
    prompts: ['Which warranties chain back through the earlier deeds?'],
    query: 'agreement parties obligations',
  },
];

function f8Scenario(prompt) {
  const explicit = prompt.match(
    /^\[f8-retrieval:(verified|hallucinated|ocr|zero|multiple)\]\s*([\s\S]*)$/,
  );
  if (explicit) {
    // Keep the worker idempotent across repeated runs on a long-lived e2e
    // stack: specs append a unique case nonce so the gateway's per-prompt
    // generation counter cannot collide with an earlier execution. The nonce
    // is harness framing, never part of the retrieval query.
    const query = explicit[2]
      .trim()
      .replace(/\s*\[f8-case:[0-9a-f-]+\]$/iu, '');
    return { mode: explicit[1], query };
  }
  return (
    F8_NATURAL_SCENARIOS.find((scenario) =>
      scenario.prompts.includes(prompt),
    ) ?? null
  );
}

function latestRetrievalPayload(input) {
  const message = [...input.messages]
    .reverse()
    .find((entry) => entry?.role === 'tool');
  const part = Array.isArray(message?.content)
    ? message.content.find(
        (entry) =>
          entry?.type === 'tool-result' &&
          entry.toolName === 'search_documents' &&
          typeof entry.result?.untrusted === 'string',
      )
    : null;
  if (!part) return null;
  const lines = part.result.untrusted.split('\n');
  if (lines.length < 3) return null;
  try {
    return JSON.parse(lines.slice(1, -1).join('\n'));
  } catch {
    return null;
  }
}

function citationQuote(match) {
  return String(match?.snippet ?? '')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 200);
}

// F11 T10 scripted web research scenarios. Same contract as the F8 retrieval
// scenarios: only the model is scripted — web_search/read_webpage are the
// production tools, executed by the real worker through the step executor
// with real operations, budgets, SSE frames and pill state. The provider and
// page transport are harness fixtures injected through configureWebresearch
// after boot (mirroring the evaluation-harness injection): the production
// SSRF defenses are never weakened, because no network access happens at all.
const F11_QUERY = 'uu pdp sanksi pasal 26';
const F11_RESULTS = [
  {
    url: 'https://peraturan.go.id/e2e-uu-27-2022',
    title: 'UU No. 27 Tahun 2022 — Perlindungan Data Pribadi',
    snippet: 'Perlindungan Data Pribadi, sanksi administratif pasal 26.',
  },
  {
    url: 'https://peraturan.bpk.go.id/e2e-uu-27-2022',
    title: 'UU 27/2022 — text as promulgated',
    snippet: 'Promulgated text in the state gazette database.',
  },
];
const F11_PAGE_MARKDOWN =
  'Fixture corpus: Pasal 26 UU PDP — sanksi administratif berupa teguran ' +
  'tertulis, penghentian sementara pemrosesan data pribadi, penghapusan ' +
  'data, dan denda administratif.';
const f11FixtureProvider = {
  id: 'e2e-fixture',
  async search(query) {
    if (query === F11_QUERY)
      return { ok: true, results: F11_RESULTS.map((r) => ({ ...r })) };
    return { ok: true, results: [] };
  },
};
const f11FixtureReader = {
  resolveAll: async () => ['93.184.216.34'],
  transport: async () => ({
    status: 200,
    headers: { 'content-type': 'text/html' },
    stream: (async function* () {
      yield new TextEncoder().encode('<html><body>fixture</body></html>');
    })(),
  }),
  extractHtml: async () => F11_PAGE_MARKDOWN,
};
function f11Scenario(prompt) {
  const match = prompt.match(/^\[f11-web:(search|read)\]\s*([\s\S]*)$/);
  if (!match) return null;
  return { mode: match[1], nonce: match[2].trim().slice(0, 200) };
}
const F11_SEARCH_ANSWER =
  'Pasal 26 UU PDP mengatur sanksi administratif bertingkat — teguran ' +
  'tertulis, penghentian sementara pemrosesan, penghapusan data, dan denda ' +
  'administratif. Sources: UU No. 27 Tahun 2022 — Perlindungan Data Pribadi ' +
  '(peraturan.go.id) and the promulgated text (peraturan.bpk.go.id).';
const F11_READ_ANSWER =
  'Saya membaca teks lengkapnya: Pasal 26 memuat empat bentuk sanksi ' +
  'administratif, termasuk denda. Source: UU No. 27 Tahun 2022 (peraturan.go.id).';
function citationMarker(match, quote) {
  const ref = match?.chunkRef;
  if (
    !ref ||
    typeof ref.documentVersionId !== 'string' ||
    !Number.isSafeInteger(ref.chunkIndex) ||
    !quote
  )
    return '';
  return `〔cite c="${ref.documentVersionId}:${ref.chunkIndex}" q="${JSON.stringify(quote).slice(1, -1)}"〕`;
}

function f8Answer(mode, payload) {
  const matches = Array.isArray(payload?.matches) ? payload.matches : [];
  if (mode === 'zero' || matches.length === 0)
    return 'I could not find a matching passage in the indexed documents.\n\nThis is not proof the clause is absent — it may still sit in a document that is not yet searchable. I can search again once indexing finishes.';
  if (mode === 'multiple') {
    const citations = matches
      .slice(0, 4)
      .map((match, index) => {
        const marker = citationMarker(match, citationQuote(match));
        return marker
          ? `The retrieved passage supports point ${index + 1}${marker}`
          : '';
      })
      .filter(Boolean)
      .join('; ');
    return citations ? `${citations}.` : 'I found no usable passage.';
  }
  const match = matches[0];
  const exact = citationQuote(match);
  const quote =
    mode === 'hallucinated'
      ? 'this passage was deliberately fabricated and never appears in the source document'
      : exact;
  const marker = citationMarker(match, quote);
  if (!marker) return 'I found a passage but could not cite it reliably.';
  return `The retrieved document passage supports the answer${marker}.`;
}

function createScriptedGateway() {
  return {
    async *generate(input) {
      const runId = input.runId;
      const attemptId = input.attemptId;
      if (!runId || !attemptId)
        throw new Error('Scripted worker requires run identities');
      const messages = Array.isArray(input.messages) ? input.messages : [];
      const lastUser = [...messages]
        .reverse()
        .find((entry) => entry?.role === 'user');
      inputShapes.set(runId, {
        stepId: input.stepId,
        attemptId: input.attemptId,
        messageCount: messages.length,
        roles: messages
          .map((entry) => entry?.role)
          .filter((role) => typeof role === 'string'),
        lastUser: lastUser ? contentShape(lastUser.content) : null,
      });
      const prompt = latestPrompt(input);
      const count = (retryCounts.get(prompt) ?? 0) + 1;
      retryCounts.set(prompt, count);
      const held = prompt.includes('[runtime-proof:hold]');
      let releasePrefix;
      let releaseSuffix;
      let releaseAnswer;
      let releaseSecondAnswer;
      const prefixGate = new Promise((resolve) => {
        releasePrefix = resolve;
      });
      const suffixGate = new Promise((resolve) => {
        releaseSuffix = resolve;
      });
      const answerGate = new Promise((resolve) => {
        releaseAnswer = resolve;
      });
      const secondAnswerGate = new Promise((resolve) => {
        releaseSecondAnswer = resolve;
      });
      // Abort-aware waits: a real provider stream rejects when the call is
      // aborted no matter when the abort lands. The pre-check covers an
      // abort that fired before this registration — without it the race
      // below never rejects and the model call outlives its cancellation.
      const aborted = new Promise((_, reject) => {
        const onAbort = () => reject(new Error('aborted'));
        if (input.signal.aborted) onAbort();
        else input.signal.addEventListener('abort', onAbort, { once: true });
      });
      aborted.catch(() => {});
      runs.set(runId, {
        blocked: false,
        prefixBlocked: held,
        answerBlocked: false,
        secondAnswerBlocked: false,
        released: false,
        releasePrefix,
        releaseSuffix,
        releaseAnswer,
        releaseSecondAnswer,
      });

      yield {
        type: 'metadata',
        generationId: `e2e-${runId}`,
        provider: 'lexon-e2e-scripted',
      };
      // F5 tool acceptance markers: the first generation of a marker prompt
      // proposes the real pause tool (the run pauses awaiting_approval over
      // the production path); the continuation after the decision falls
      // through to the scripted text answer below.
      const f5ToolCall =
        count === 1 && prompt.includes('[f5-tools:ask]')
          ? {
              toolName: 'ask_user',
              input: {
                questions: [
                  {
                    questionId: 'q1',
                    text: 'Kontrak jenis apa yang Anda maksud?',
                    kind: 'single',
                    options: [
                      {
                        label: 'Perjanjian kerja',
                        description: 'PKWT atau PKWTT',
                      },
                      {
                        label: 'Sewa-menyewa',
                        description: 'Tanah, bangunan, atau kendaraan',
                      },
                    ],
                    allowFreeText: true,
                  },
                ],
              },
            }
          : count === 1 && prompt.includes('[f5-tools:rename]')
            ? {
                toolName: 'rename_chat',
                input: { newTitle: 'Somasi PT Sinar' },
              }
            : null;
      if (f5ToolCall) {
        yield {
          type: 'tool-proposal',
          toolCallId: `f5-${f5ToolCall.toolName}-${runId}`,
          toolName: f5ToolCall.toolName,
          input: f5ToolCall.input,
        };
        yield { type: 'usage', usage: { inputTokens: 4, outputTokens: 4 } };
        yield {
          type: 'outcome',
          outcome: {
            finishReason: 'tool_calls',
            attemptOutcome: 'succeeded',
            retryable: false,
            generationId: `e2e-${runId}`,
            provider: 'lexon-e2e-scripted',
            usage: { inputTokens: 4, outputTokens: 4 },
          },
        };
        runs.delete(runId);
        return;
      }
      // F14 document-edit acceptance marker: only the model is scripted.
      // The prompt carries real fixture ids so the production pause, approval,
      // canonical worker mutation, immutable version, and decision card all
      // execute through the ordinary backend/tool path.
      const f14Edit = prompt.match(
        /\[f14-edit-document:([0-9a-f-]{36}):([0-9a-f-]{36})\]/u,
      );
      if (count === 1 && f14Edit) {
        yield {
          type: 'tool-proposal',
          toolCallId: `f14-edit-document-${runId}`,
          toolName: 'edit_document',
          input: {
            documentId: f14Edit[1],
            versionId: f14Edit[2],
            substitutions: [
              {
                find: 'within 7 days',
                replace: 'within 30 days',
                reason: 'Align the payment deadline.',
              },
            ],
          },
        };
        yield { type: 'usage', usage: { inputTokens: 4, outputTokens: 4 } };
        yield {
          type: 'outcome',
          outcome: {
            finishReason: 'tool_calls',
            attemptOutcome: 'succeeded',
            retryable: false,
            generationId: `e2e-${runId}`,
            provider: 'lexon-e2e-scripted',
            usage: { inputTokens: 4, outputTokens: 4 },
          },
        };
        runs.delete(runId);
        return;
      }
      // F12 subagent acceptance markers: only the parent/child model output is
      // scripted. `delegate_subagent` admission, child execution, scoped and
      // typed refusals, budget exhaustion, cancellation cascade, persistence,
      // SSE projection, and parent continuation all remain production code.
      const f12Parent = prompt.match(
        /^\[f12-subagents:(parallel|scope-limit|cancel|budget)\]\s+([\s\S]+)$/u,
      );
      if (f12Parent && count === 1) {
        const parentTask = f12Parent[2].trim();
        const childTask = (suffix) =>
          `${parentTask} — delegated aspect ${suffix}`;
        const heldChildTask = (suffix) =>
          `${parentTask} [runtime-proof:hold] — delegated aspect ${suffix}`;
        const missingDocumentId = '00000000-0000-4000-8000-000000000999';
        const calls =
          f12Parent[1] === 'parallel'
            ? [
                {
                  title: 'Compare termination clauses',
                  task: heldChildTask('termination'),
                  effort: 'standard',
                },
                {
                  title: 'Compare liability caps',
                  task: heldChildTask('liability'),
                  effort: 'standard',
                },
              ]
            : f12Parent[1] === 'scope-limit'
              ? [
                  {
                    title: 'Review unavailable document',
                    task: childTask('unavailable document'),
                    effort: 'quick',
                    documentIds: [missingDocumentId],
                  },
                  ...Array.from({ length: 6 }, (_, index) => ({
                    title: `Delegated aspect ${index + 1}`,
                    task: childTask(`scope-limit ${index + 1}`),
                    effort: 'quick',
                  })),
                ]
              : f12Parent[1] === 'cancel'
                ? [
                    {
                      title: 'Compare termination clauses',
                      task: heldChildTask('cancellation'),
                      effort: 'standard',
                    },
                  ]
                : [
                    {
                      title: 'Compare termination clauses',
                      task: `${parentTask} [f12-subagent-child:loop]`,
                      effort: 'quick',
                    },
                  ];
        for (const [index, input] of calls.entries()) {
          yield {
            type: 'tool-proposal',
            toolCallId: `f12-subagent-${index + 1}-${runId}`,
            toolName: 'delegate_subagent',
            input,
          };
        }
        yield { type: 'usage', usage: { inputTokens: 8, outputTokens: 8 } };
        yield {
          type: 'outcome',
          outcome: {
            finishReason: 'tool_calls',
            attemptOutcome: 'succeeded',
            retryable: false,
            generationId: `e2e-${runId}`,
            provider: 'lexon-e2e-scripted',
            usage: { inputTokens: 8, outputTokens: 8 },
          },
        };
        runs.delete(runId);
        return;
      }
      // A budget child keeps choosing the production document-retrieval tool.
      // The quick delegation budget, not the script, decides when the child
      // must produce a tool-less partial answer.
      if (prompt.includes('[f12-subagent-child:loop]') && count <= 10) {
        yield {
          type: 'tool-proposal',
          toolCallId: `f12-child-search-${count}-${runId}`,
          toolName: 'search_documents',
          input: { query: `termination aspect ${count}` },
        };
        yield { type: 'usage', usage: { inputTokens: 8, outputTokens: 4 } };
        yield {
          type: 'outcome',
          outcome: {
            finishReason: 'tool_calls',
            attemptOutcome: 'succeeded',
            retryable: false,
            generationId: `e2e-${runId}`,
            provider: 'lexon-e2e-scripted',
            usage: { inputTokens: 8, outputTokens: 4 },
          },
        };
        runs.delete(runId);
        return;
      }
      // F9 memory acceptance markers (task 9): the first generation of a
      // propose marker proposes the real approval-gated `propose_memory`
      // write — pause, panel, decision, transactional write and resume all
      // travel the production path; only the model is scripted. The memory
      // content is the rest of the prompt so each spec controls it exactly
      // (synthetic tokens, never client data). `[f9-memory:recall] <token>`
      // answers whether the token reached the model inside a system-role
      // message — the injected memory context — proving injection or its
      // absence (toggle-off, audience exclusion) through the answer text.
      const f9Update = prompt.match(
        /^\[f9-memory:propose-update:([0-9a-f-]{36})\]\s+([\s\S]+)$/u,
      );
      const f9Propose = prompt.match(
        /^\[f9-memory:propose-(user|project)\]\s+([\s\S]+)$/u,
      );
      const f9ToolCall =
        count === 1 && f9Update
          ? {
              toolName: 'propose_memory',
              input: {
                scope: 'project',
                operation: 'update',
                targetItemId: f9Update[1],
                content: f9Update[2].trim(),
                reason: 'The conversation confirmed this update.',
              },
            }
          : count === 1 && f9Propose
            ? {
                toolName: 'propose_memory',
                input: {
                  scope: f9Propose[1],
                  operation: 'add',
                  content: f9Propose[2].trim(),
                  reason: 'You asked Lexon to remember this.',
                },
              }
            : null;
      if (f9ToolCall) {
        yield {
          type: 'tool-proposal',
          toolCallId: `f9-propose-memory-${runId}`,
          toolName: f9ToolCall.toolName,
          input: f9ToolCall.input,
        };
        yield { type: 'usage', usage: { inputTokens: 4, outputTokens: 4 } };
        yield {
          type: 'outcome',
          outcome: {
            finishReason: 'tool_calls',
            attemptOutcome: 'succeeded',
            retryable: false,
            generationId: `e2e-${runId}`,
            provider: 'lexon-e2e-scripted',
            usage: { inputTokens: 4, outputTokens: 4 },
          },
        };
        runs.delete(runId);
        return;
      }
      // The recall scan looks at system-role messages only: memory context
      // arrives fenced inside the injected system message, while user/assistant
      // turns of this conversation never enter it — so a hit proves the memory
      // provider injected the item into this run's model input.
      const f9Recall = prompt.match(/^\[f9-memory:recall\]\s+(\S+)/u);
      let f9RecallAnswer;
      if (f9Recall) {
        const token = f9Recall[1];
        const systemText = messages
          .filter((entry) => entry?.role === 'system')
          .map((entry) =>
            typeof entry?.content === 'string' ? entry.content : '',
          )
          .join('\n');
        f9RecallAnswer = `memory-scan ${token}: ${systemText.includes(token) ? 'present' : 'absent'}`;
      }
      const webScenario = f11Scenario(prompt);
      if (webScenario) {
        if (count === 1) {
          yield {
            type: 'tool-proposal',
            toolCallId: `f11-search-${runId}`,
            toolName: 'web_search',
            input: { query: F11_QUERY },
          };
          yield { type: 'usage', usage: { inputTokens: 8, outputTokens: 4 } };
          yield {
            type: 'outcome',
            outcome: {
              finishReason: 'tool_calls',
              attemptOutcome: 'succeeded',
              retryable: false,
              generationId: `e2e-${runId}`,
              provider: 'lexon-e2e-scripted',
              usage: { inputTokens: 8, outputTokens: 4 },
            },
          };
          runs.delete(runId);
          return;
        }
        if (webScenario.mode === 'read' && count === 2) {
          yield {
            type: 'tool-proposal',
            toolCallId: `f11-read-${runId}`,
            toolName: 'read_webpage',
            input: { url: F11_RESULTS[0].url },
          };
          yield { type: 'usage', usage: { inputTokens: 8, outputTokens: 4 } };
          yield {
            type: 'outcome',
            outcome: {
              finishReason: 'tool_calls',
              attemptOutcome: 'succeeded',
              retryable: false,
              generationId: `e2e-${runId}`,
              provider: 'lexon-e2e-scripted',
              usage: { inputTokens: 8, outputTokens: 4 },
            },
          };
          runs.delete(runId);
          return;
        }
        const answer =
          webScenario.mode === 'read' ? F11_READ_ANSWER : F11_SEARCH_ANSWER;
        for (const text of [...answer]) yield { type: 'text', text };
        yield { type: 'usage', usage: { inputTokens: 8, outputTokens: 8 } };
        yield {
          type: 'outcome',
          outcome: {
            finishReason: 'stop',
            attemptOutcome: 'succeeded',
            retryable: false,
            generationId: `e2e-${runId}`,
            provider: 'lexon-e2e-scripted',
            usage: { inputTokens: 8, outputTokens: 8 },
          },
        };
        runs.delete(runId);
        return;
      }
      const retrievalScenario = f8Scenario(prompt);
      if (retrievalScenario) {
        if (count === 1) {
          yield {
            type: 'tool-proposal',
            toolCallId: `f8-search-${runId}`,
            toolName: 'search_documents',
            input: { query: retrievalScenario.query },
          };
          yield { type: 'usage', usage: { inputTokens: 8, outputTokens: 4 } };
          yield {
            type: 'outcome',
            outcome: {
              finishReason: 'tool_calls',
              attemptOutcome: 'succeeded',
              retryable: false,
              generationId: `e2e-${runId}`,
              provider: 'lexon-e2e-scripted',
              usage: { inputTokens: 8, outputTokens: 4 },
            },
          };
          runs.delete(runId);
          return;
        }
        const scriptedAnswer = f8Answer(
          retrievalScenario.mode,
          latestRetrievalPayload(input),
        );
        for (const text of [...scriptedAnswer]) yield { type: 'text', text };
        yield { type: 'usage', usage: { inputTokens: 8, outputTokens: 8 } };
        yield {
          type: 'outcome',
          outcome: {
            finishReason: 'stop',
            attemptOutcome: 'succeeded',
            retryable: false,
            generationId: `e2e-${runId}`,
            provider: 'lexon-e2e-scripted',
            usage: { inputTokens: 8, outputTokens: 8 },
          },
        };
        runs.delete(runId);
        return;
      }
      if (prompt.includes('[task14:preview]')) {
        yield { type: 'reasoning-start', attemptId };
        yield {
          type: 'reasoning-summary-delta',
          attemptId,
          text: 'The clause shifts open-ended responsibility to the supplier.\n\n- Cap direct damages.\n- Exclude indirect loss.\n\n![remote summary image](https://remote.invalid/summary.png)',
        };
        yield { type: 'reasoning-end', attemptId, durationMs: 2_300 };
        await new Promise((resolve) => setTimeout(resolve, 450));
      } else if (prompt.includes('[runtime-proof:reasoning]')) {
        yield { type: 'reasoning-start', attemptId };
        yield {
          type: 'reasoning-summary-delta',
          attemptId,
          text: 'Synthetic reasoning summary.',
        };
        yield { type: 'reasoning-end', attemptId, durationMs: 17 };
      } else if (prompt.includes('[task14:raw-duration]')) {
        yield { type: 'reasoning-start', attemptId };
        yield { type: 'reasoning-end', attemptId, durationMs: 2_300 };
      }
      if (held && prompt.includes('[task14:preview]')) {
        await Promise.race([prefixGate, aborted]);
        const run = runs.get(runId);
        if (run) {
          run.prefixBlocked = false;
          run.blocked = false;
        }
      }
      if (held && !prompt.includes('[task14:preview]')) {
        await Promise.race([prefixGate, aborted]);
        const run = runs.get(runId);
        if (run) run.prefixBlocked = false;
        yield { type: 'text', text: 'Answer prefix — ' };
        if (run) run.blocked = true;
        await Promise.race([suffixGate, aborted]);
        if (run) run.blocked = false;
        yield { type: 'text', text: 'answer suffix.' };
      } else if (prompt.includes('[indicator-trace:long]')) {
        // Deterministic long stream: 800 chunks of "NNNN " at ~16 ms each.
        for (let index = 0; index < 800; index += 1) {
          yield {
            type: 'text',
            text: `${String(index).padStart(4, '0')} `,
          };
          await new Promise((resolve) => setTimeout(resolve, 16));
        }
      } else if (prompt.includes('[runtime-proof:error]') && count === 1) {
        yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } };
        yield {
          type: 'outcome',
          outcome: {
            finishReason: 'error',
            attemptOutcome: 'failed',
            retryable: false,
            safeCode: 'AI_PROVIDER_UNAVAILABLE',
            generationId: `e2e-${runId}`,
            provider: 'lexon-e2e-scripted',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        };
        return;
      } else {
        const answer = prompt.includes('[task14:preview]')
          ? '## Liability review\n\nThe supplier accepts **uncapped direct liability** in section 8.\n\n- Add a fee-based cap.\n- Exclude consequential and indirect damages.\n- Keep the carve-outs narrow and explicit.\n\n![remote answer image](https://remote.invalid/answer.png)\n\nSee the [contract text](https://example.test/contract).'
          : prompt.includes('[task14:byte-boundary]')
            ? 'Accepted exact 16,384-byte prompt.'
            : prompt.includes('[runtime-proof:reasoning]')
              ? 'Reasoned synthetic answer.'
              : prompt.includes('[runtime-proof:error]')
                ? 'Try again succeeded.'
                : prompt.includes('[runtime-proof:edit-unique]')
                  ? `Edited answer-${runId}.`
                  : prompt.includes('[runtime-proof:edit]')
                    ? 'Edited answer.'
                    : prompt.includes('[runtime-proof:regenerate]')
                      ? `Sibling answer ${count}.`
                      : f12Parent
                        ? 'Delegated comparison complete: the delegated findings are reconciled in this answer without hiding partial or refused work.'
                        : f9RecallAnswer !== undefined
                          ? f9RecallAnswer
                          : `Scripted answer: ${prompt.replace(/\[(?:runtime-proof|f5-tools|f9-memory|f12-subagents):[^\]]+\]/g, '').trim()}`;
        const parts = [...answer].map((text) => ({ type: 'text', text }));
        if (prompt.includes('[task14:preview]')) {
          for (let index = 0; index < answer.length; index += 24) {
            yield { type: 'text', text: answer.slice(index, index + 24) };
            if (held && index === 0) {
              const run = runs.get(runId);
              if (run) run.answerBlocked = true;
              await Promise.race([answerGate, aborted]);
              if (run) run.answerBlocked = false;
            }
            if (held && index === 24) {
              const run = runs.get(runId);
              if (run) run.secondAnswerBlocked = true;
              await Promise.race([secondAnswerGate, aborted]);
              if (run) run.secondAnswerBlocked = false;
            }
            await new Promise((resolve) => setTimeout(resolve, 16));
          }
        } else {
          for (const part of parts) yield part;
        }
      }

      yield { type: 'usage', usage: { inputTokens: 4, outputTokens: 4 } };
      yield {
        type: 'outcome',
        outcome: {
          finishReason: 'stop',
          attemptOutcome: 'succeeded',
          retryable: false,
          generationId: `e2e-${runId}`,
          provider: 'lexon-e2e-scripted',
          usage: { inputTokens: 4, outputTokens: 4 },
        },
      };
      runs.delete(runId);
    },
  };
}

await rm(socketPath, { force: true });
const control = createServer((socket) => {
  socket.setEncoding('utf8');
  socket.setTimeout(5000, () => socket.destroy());
  let buffer = '';
  socket.on('data', async (chunk) => {
    buffer += chunk;
    if (buffer.length > 16_384) return socket.destroy();
    if (!buffer.includes('\n')) return;
    try {
      const { op, runId, cursor } = JSON.parse(buffer.split('\n')[0]);
      if (
        ![
          'status',
          'release-prefix',
          'release-answer',
          'release-second-answer',
          'release',
          'cursor',
          'stream-state',
          'publication-stats',
          'trim',
          'shape',
          'database-tree',
          'expire',
          'sweep',
        ].includes(op) ||
        typeof runId !== 'string' ||
        !uuidPattern.test(runId)
      )
        throw new Error('invalid control command');
      if (op === 'database-tree') {
        const tenant = JSON.parse(cursor);
        const result = await readTenantChatTree(runId, tenant);
        socket.end(JSON.stringify(result) + '\n');
        return;
      }
      if (op === 'expire') {
        const keys = ['events', 'guard', 'generation'].map(
          (suffix) => `${config.queuePrefix}:{run-streams}:${runId}:${suffix}`,
        );
        const before = await streamInspector.exists(...keys);
        const armedResults = await Promise.all(
          keys.map((key) => streamInspector.pexpire(key, 500)),
        );
        const armed = armedResults.reduce((count, result) => count + result, 0);
        const ttls = await Promise.all(
          keys.map((key) => streamInspector.pttl(key)),
        );
        const hadPositiveTtl = before === 3 && ttls.every((ttl) => ttl > 0);
        const deadline = Date.now() + 1_500;
        let remaining = await streamInspector.exists(...keys);
        while (remaining > 0 && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 25));
          remaining = await streamInspector.exists(...keys);
        }
        socket.end(
          JSON.stringify({ before, armed, hadPositiveTtl, remaining }) + '\n',
        );
        return;
      }
      if (op === 'sweep') {
        // Drives the same §7 job handler the 60 s BullMQ scheduler runs, so
        // specs never wait on the cadence; the runId argument is unused.
        const expirySweep = app.get(OperationExpirySweep, { strict: false });
        await expirySweep.sweep();
        socket.end(JSON.stringify({ swept: true }) + '\n');
        return;
      }
      const run = runs.get(runId);
      if (op === 'shape') {
        socket.end(JSON.stringify(inputShapes.get(runId) ?? null) + '\n');
        return;
      }
      if (op === 'stream-state') {
        const tenantProvided = typeof cursor === 'string' && cursor.length > 0;
        const databaseState = tenantProvided
          ? await readRunStreamState(runId, JSON.parse(cursor))
          : undefined;
        const rows = await streamInspector.xrange(
          `${config.queuePrefix}:{run-streams}:${runId}:events`,
          '-',
          '+',
          'COUNT',
          64,
        );
        socket.end(
          JSON.stringify({
            count: rows.length,
            entries: rows.map(([id, fields]) => {
              let type;
              try {
                const parsed = JSON.parse(fields?.[1] ?? '{}');
                if (typeof parsed.type === 'string') type = parsed.type;
              } catch {
                type = undefined;
              }
              return {
                id,
                ...(type ? { type } : {}),
                ...(typeof fields?.[3] === 'string'
                  ? { generation: fields[3] }
                  : {}),
              };
            }),
            ...(tenantProvided ? { database: databaseState } : {}),
          }) + '\n',
        );
        return;
      }
      if (op === 'publication-stats') {
        socket.end(
          JSON.stringify({
            publicationDeadlineMs: observedRunStreams?.publicationDeadlineMs,
            publications: publicationSamples.filter(
              (sample) => sample.runId === runId,
            ),
          }) + '\n',
        );
        return;
      }
      if (op === 'cursor') {
        if (
          typeof cursor !== 'string' ||
          !/^\d{1,9}:\d{1,20}-\d{1,10}$/.test(cursor)
        )
          throw new Error('invalid cursor');
        const redisId = cursor.slice(cursor.indexOf(':') + 1);
        const exists = await streamInspector.xrange(
          `${config.queuePrefix}:{run-streams}:${runId}:events`,
          redisId,
          redisId,
          'COUNT',
          1,
        );
        socket.end(JSON.stringify({ exists: exists.length === 1 }) + '\n');
        return;
      }
      if (op === 'trim') {
        const removed = await streamInspector.xtrim(
          `${config.queuePrefix}:{run-streams}:${runId}:events`,
          'MAXLEN',
          0,
        );
        socket.end(JSON.stringify({ removed }) + '\n');
        return;
      }
      if (op === 'release' && run && !run.released) {
        run.released = true;
        run.blocked = false;
        run.releaseSuffix();
      }
      if (op === 'release-prefix' && run && run.prefixBlocked)
        run.releasePrefix();
      if (op === 'release-answer' && run && run.answerBlocked)
        run.releaseAnswer();
      if (op === 'release-second-answer' && run && run.secondAnswerBlocked)
        run.releaseSecondAnswer();
      socket.end(
        JSON.stringify(
          run
            ? {
                blocked: run.blocked,
                prefixBlocked: run.prefixBlocked,
                answerBlocked: run.answerBlocked,
                secondAnswerBlocked: run.secondAnswerBlocked,
                released: run.released,
              }
            : null,
        ) + '\n',
      );
    } catch {
      socket.end('null\n');
    }
  });
});
await new Promise((resolve, reject) => {
  control.once('error', reject);
  control.listen(socketPath, resolve);
});
await chmod(socketPath, 0o600);

// F13 STOP (d): deterministic structured extraction provider. This replaces
// only the provider-shaped object call; queueing, cell persistence, citations,
// usage settlement, and SSE publication remain the production pipeline.
function scriptedTabularCaller() {
  // These are provider-schema values, not contract typed values: the prompt
  // schema asks the model for the raw textual/number/date/select shape and
  // the extractor wraps the accepted value into its typed contract form.
  const candidates = [
    'Scripted extraction',
    { value: 30, unit: 'days' },
    { amount: 250000, currency: 'USD' },
    '2027-01-15',
    true,
    ['Scripted extraction'],
  ];
  return {
    async call(input) {
      // Keep the row in its running state long enough for the browser harness
      // to observe the database and SSE transition before pausing the worker;
      // the pause then freezes this deterministic provider wait rather than
      // any production queue machinery.
      await new Promise((resolve) => setTimeout(resolve, 8_000));
      const shape =
        input.schema &&
        typeof input.schema === 'object' &&
        'shape' in input.schema
          ? input.schema.shape
          : {};
      const output = {};
      for (const [key, cellSchema] of Object.entries(shape)) {
        let accepted = null;
        if (cellSchema && typeof cellSchema.safeParse === 'function') {
          for (const candidate of candidates) {
            if (
              cellSchema.safeParse({ value: candidate, citations: [] }).success
            ) {
              accepted = candidate;
              break;
            }
          }
        }
        output[key] = {
          value: accepted,
          citations:
            accepted === null
              ? []
              : [
                  {
                    chunkIndex: 0,
                    page: 1,
                    paragraph: null,
                    excerpt:
                      'The agreement may be terminated with thirty days written notice.',
                  },
                ],
        };
      }
      return {
        output,
        usage: { inputTokens: 420, outputTokens: 96, cachedInputTokens: 0 },
        costUsd: '0.0005',
        generationId: 'gen-scripted-fixture',
        provider: 'scripted-fixture',
      };
    },
  };
}
const { TABULAR_STRUCTURED_MODEL_CALLER } =
  await import('../../dist/infrastructure/ai/structured-object-caller.js');

const dynamic = AiWorkerRootModule.forConfig(config);
const testRoot = {
  ...dynamic,
  providers: [
    ...(dynamic.providers ?? []),
    { provide: MODEL_GATEWAY, useValue: createScriptedGateway() },
    {
      provide: TABULAR_STRUCTURED_MODEL_CALLER,
      useValue: scriptedTabularCaller(),
    },
  ],
};
const app = await NestFactory.createApplicationContext(testRoot, {
  bufferLogs: true,
  abortOnError: false,
});
observedRunStreams = app.get(RunStreams, { strict: false });
if (observedRunStreams)
  Object.defineProperty(observedRunStreams, 'publicationDeadlineMs', {
    value: composePublicationDeadlineMs,
  });
// F11 T10: replace the (dummy-key) production provider with the fixture
// corpus and fixture page transport — the boot-time wiring inside the
// application context runs first, so this override must land after it.
// The holder mutates in place; every subsequently executed run sees the
// fixtures. The production SSRF path never runs in the harness.
const { configureWebresearch } =
  await import('../../dist/modules/webresearch/index.js');
configureWebresearch({
  provider: f11FixtureProvider,
  reader: f11FixtureReader,
});
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  await app.close();
  await streamInspector.quit().catch(() => undefined);
  await new Promise((resolve) => control.close(resolve));
  await rm(socketPath, { force: true });
}
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => {
    void close().catch(() => {
      process.exitCode = 1;
    });
  });
