import { ServerResponse } from 'node:http';
import { createServer } from 'node:net';
import { AsyncLocalStorage } from 'node:async_hooks';
import { chmod, rm } from 'node:fs/promises';
import { HttpException } from '@nestjs/common';
import Redis from 'ioredis';
import pg from 'pg';
import {
  createPoolMetrics,
  createSseCounter,
  observeSseResponses,
  percentile,
} from '../load/burst-harness.mjs';
import { createCloseCounters } from '../load/close-counters.mjs';
import { loadRuntimeConfig } from '../../dist/config/runtime-config.js';
import { SafeErrorFilter } from '../../dist/modules/platform/error.filter.js';
import { RunEventsService } from '../../dist/modules/chat/run-events.service.js';
import { IdentityError } from '../../dist/modules/identity-access/identity-error.js';
import { IdentitySessionService } from '../../dist/modules/identity-access/identity-session.service.js';
import { TenantTransactionTimeoutError } from '../../dist/infrastructure/db/tenant-database.js';
import { SseConnectionRegistry } from '../../dist/infrastructure/queue/sse-connection-registry.js';
import { SseStreamReader } from '../../dist/infrastructure/queue/sse-stream-reader.js';
import { StreamHub } from '../../dist/infrastructure/queue/stream-hub.js';
import { stepJobId } from '../../dist/modules/chat/step-job-id.js';
import { Queue } from 'bullmq';

const socketPath = '/run/lexon/health/chat-load-control.sock';
const config = loadRuntimeConfig('api', process.env);
const purposes = [
  'reader',
  'limiter',
  'control',
  'queue',
  'auth',
  'notifications',
  'other',
  'health',
];
let nextClientName = 0;
const originalConnect = Redis.prototype.connect;
Redis.prototype.connect = function (...args) {
  const stack = new Error().stack ?? '';
  const purpose = stack.includes('sse-stream-reader')
    ? 'reader'
    : stack.includes('auth-limiter')
      ? 'limiter'
      : stack.includes('sse-connection-registry') ||
          stack.includes('cancel-signals')
        ? 'control'
        : stack.includes('queue-producer') ||
            stack.includes('run-streams') ||
            stack.includes('step-permits')
          ? 'queue'
          : stack.includes('valkey-policy') ||
              stack.includes('runtime-lifecycle')
            ? 'health'
            : 'other';
  try {
    if (this.options.connectionName !== 'lexon-load-control-observer')
      this.options.connectionName = `lexon-load-${purpose}-${++nextClientName}`;
  } catch {
    // Test-only names are observational and never required for Redis behavior.
  }
  return originalConnect.apply(this, args);
};

// Test-only pg-pool metric (F4.2 item 27): active only with LEXON_LOAD_METRICS=1.
const poolMetrics = createPoolMetrics(process.env);
const sseCounter = createSseCounter(process.env);
let peakRssBytes = 0;
if (poolMetrics.enabled) {
  const originalPoolConnect = pg.Pool.prototype.connect;
  pg.Pool.prototype.connect = function (...args) {
    // The auth pool is the only pool with this exact shape.
    if (
      this.options.max === 10 &&
      this.options.connectionTimeoutMillis === 10000
    )
      poolMetrics.observe(this);
    return originalPoolConnect.apply(this, args);
  };
  setInterval(() => {
    poolMetrics.sample();
    peakRssBytes = Math.max(peakRssBytes, process.memoryUsage.rss());
  }, 20).unref();
}

const safeAuthErrorCodes = new Set([
  'AUTH_REQUIRED',
  'AUTH_EMAIL_VERIFICATION_REQUIRED',
  'AUTH_2FA_REQUIRED',
  'AUTH_REAUTH_REQUIRED',
  'AUTH_RATE_LIMITED',
  'AUTH_UNAVAILABLE',
]);
const safePostgresErrorCodes = new Set([
  '08000',
  '08001',
  '08003',
  '08004',
  '08006',
  '08P01',
  '28000',
  '28P01',
  '40001',
  '40P01',
  '53100',
  '53200',
  '53300',
  '57014',
  '58000',
  '58030',
  '57P01',
  '57P02',
  '57P03',
  '57P04',
  '57P05',
]);
function safeErrorCategory(error) {
  if (error instanceof IdentityError && safeAuthErrorCodes.has(error.code))
    return `IdentityError:${error.code}`;
  if (error instanceof TenantTransactionTimeoutError)
    return 'TenantTransactionTimeoutError';
  if (error instanceof HttpException)
    return `HttpException:${error.getStatus()}`;
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string' &&
    /^[0-9A-Z]{5}$/u.test(error.code)
  )
    return `Postgres:${error.code}`;
  if (error instanceof Error) {
    if (error.message === 'Query read timeout') return 'PgQueryTimeout';
    if (error.message === 'timeout expired') return 'PgConnectionTimeout';
    if (error.message === 'timeout exceeded when trying to connect')
      return 'PgPoolAcquireTimeout';
  }
  return 'OtherError';
}

const preServiceGetEvents = { total: 0, byFailure: {} };
const authResolutionScope = new AsyncLocalStorage();
const authTransactionObservation = {
  entered: 0,
  succeeded: 0,
  errors: {},
  durationBuckets: {},
};

function authTransactionErrorCategory(error) {
  try {
    const seen = new Set();
    let current = error;
    for (let depth = 0; depth < 6 && current && !seen.has(current); depth++) {
      if (typeof current !== 'object') break;
      seen.add(current);
      if (
        current instanceof IdentityError &&
        safeAuthErrorCodes.has(current.code)
      )
        return `IdentityError:${current.code}`;
      if (current instanceof TenantTransactionTimeoutError)
        return 'TenantTransactionTimeoutError';
      if (
        'code' in current &&
        typeof current.code === 'string' &&
        /^[0-9A-Z]{5}$/u.test(current.code)
      )
        return safePostgresErrorCodes.has(current.code)
          ? `Postgres:${current.code}`
          : 'PostgresOther';
      if (current.message === 'Query read timeout') return 'PgQueryTimeout';
      if (current.message === 'timeout expired') return 'PgConnectionTimeout';
      if (current.message === 'timeout exceeded when trying to connect')
        return 'PgPoolAcquireTimeout';
      current = 'cause' in current ? current.cause : undefined;
    }
  } catch {
    return 'OtherError';
  }
  return 'OtherError';
}

function authTransactionDurationBucket(milliseconds) {
  if (milliseconds < 100) return 'under100ms';
  if (milliseconds < 500) return '100to499ms';
  if (milliseconds < 2000) return '500to1999ms';
  if (milliseconds < 5000) return '2000to4999ms';
  return '5000msOrMore';
}

const observedIdentityServices = new WeakSet();
const originalIdentityResolve = IdentitySessionService.prototype.resolve;
IdentitySessionService.prototype.resolve = function (...args) {
  if (!observedIdentityServices.has(this)) {
    observedIdentityServices.add(this);
    const integration = this.integration;
    const originalTransaction = integration.transaction;
    const observedIntegration = new Proxy(
      { ...integration },
      {
        get(target, property) {
          if (property !== 'transaction')
            return Reflect.get(integration, property, integration);
          return function (...transactionArgs) {
            if (!authResolutionScope.getStore())
              return Reflect.apply(
                originalTransaction,
                integration,
                transactionArgs,
              );
            authTransactionObservation.entered += 1;
            const startedAt = performance.now();
            const recordDuration = () => {
              const bucket = authTransactionDurationBucket(
                performance.now() - startedAt,
              );
              authTransactionObservation.durationBuckets[bucket] =
                (authTransactionObservation.durationBuckets[bucket] ?? 0) + 1;
            };
            const recordError = (error) => {
              const category = authTransactionErrorCategory(error);
              authTransactionObservation.errors[category] =
                (authTransactionObservation.errors[category] ?? 0) + 1;
              recordDuration();
            };
            let result;
            try {
              result = Reflect.apply(
                originalTransaction,
                integration,
                transactionArgs,
              );
            } catch (error) {
              recordError(error);
              throw error;
            }
            if (!result || typeof result.then !== 'function') {
              authTransactionObservation.succeeded += 1;
              recordDuration();
              return result;
            }
            result.then(() => {
              authTransactionObservation.succeeded += 1;
              recordDuration();
            }, recordError);
            return result;
          };
        },
      },
    );
    this.integration = observedIntegration;
  }
  return authResolutionScope.run(true, () =>
    Reflect.apply(originalIdentityResolve, this, args),
  );
};

const originalFilterCatch = SafeErrorFilter.prototype.catch;
SafeErrorFilter.prototype.catch = function (error, host) {
  try {
    const request = host.switchToHttp().getRequest();
    if (
      request.method === 'GET' &&
      /^\/api\/runs\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/events(?:\?.*)?$/iu.test(
        request.originalUrl ?? request.url ?? '',
      )
    ) {
      const category = safeErrorCategory(error);
      preServiceGetEvents.total += 1;
      preServiceGetEvents.byFailure[category] =
        (preServiceGetEvents.byFailure[category] ?? 0) + 1;
    }
  } catch {
    // Diagnostic observation must never affect exception handling.
  }
  return Reflect.apply(originalFilterCatch, this, [error, host]);
};

const { app } = await import('./auth-api-main.mjs');
const hub = app.get(StreamHub, { strict: false });
const reader = app.get(SseStreamReader, { strict: false });
const registry = app.get(SseConnectionRegistry, { strict: false });
const events = app.get(RunEventsService, { strict: false });
const observer = new Redis(config.valkey.streamsUrl, {
  lazyConnect: true,
  connectionName: 'lexon-load-control-observer',
  enableOfflineQueue: false,
  maxRetriesPerRequest: 0,
  retryStrategy: () => null,
  connectTimeout: 500,
  commandTimeout: 1500,
});
observer.on('error', () => undefined);
await observer.connect();
const observerClientId = Number(await observer.client('ID'));

const owners = [];
const loadRunOwnerIndex = new Map();
function newCauseCounters() {
  return [0, 1].map(() => ({
    renewal: { succeeded: 0, missing: 0, rejected: 0 },
    revalidation: {
      succeeded: 0,
      authRequired: 0,
      auth2faRequired: 0,
      authUnavailable: 0,
      other: 0,
    },
    connect: { entered: 0, errors: {} },
    ownership: { present: 0, missing: 0, errors: 0 },
    snapshot: { present: 0, missing: 0, errors: 0 },
    tenantTransaction: { timeouts: 0, otherErrors: 0 },
  }));
}
let causeCounters = newCauseCounters();

function ownerIndexForUser(userId) {
  const index = owners.indexOf(userId);
  return index < 0 ? undefined : index;
}

function countCause(ownerIndex, group, outcome) {
  if (ownerIndex === undefined) return;
  const counters = causeCounters[ownerIndex]?.[group];
  if (!counters || typeof counters[outcome] !== 'number') return;
  counters[outcome] += 1;
}

function observeCall(receiver, original, args, ownerIndex, onSuccess, onError) {
  let result;
  try {
    result = Reflect.apply(original, receiver, args);
  } catch (error) {
    onError(error, ownerIndex);
    throw error;
  }
  if (!result || typeof result.then !== 'function') {
    onSuccess(result, ownerIndex);
    return result;
  }
  result.then(
    (value) => onSuccess(value, ownerIndex),
    (error) => onError(error, ownerIndex),
  );
  return result;
}

function countTenantTransactionError(error, ownerIndex) {
  countCause(
    ownerIndex,
    'tenantTransaction',
    error instanceof TenantTransactionTimeoutError ? 'timeouts' : 'otherErrors',
  );
}

const originalEventsConnect = events.connect;
events.connect = function (...args) {
  const ownerIndex = ownerIndexForUser(args[0]?.userId);
  if (ownerIndex !== undefined) causeCounters[ownerIndex].connect.entered += 1;
  return observeCall(
    this,
    originalEventsConnect,
    args,
    ownerIndex,
    () => undefined,
    (error, index) => {
      if (index === undefined) return;
      const category = safeErrorCategory(error);
      const errors = causeCounters[index].connect.errors;
      errors[category] = (errors[category] ?? 0) + 1;
    },
  );
};

// The write rendezvous pairs a service sink (which names a close reason) to
// its counted response: a counted stream's body writes all run inside
// `withStreamKey`, so `onResponseWrite` can bind the response to that key.
// The service close is the backstop rendezvous: a wrapped `sink.close`
// reaches `response.end()` inside `withStreamKey` too, so a counted stream
// whose close lands before any body write still binds — the end hook keeps
// an unpaired close (and its second reason) impossible for instrumented
// streams. First reason wins per stream in the close counters.
let activeStreamKey;
const streamKeys = new WeakMap();
function withStreamKey(key, run) {
  const previous = activeStreamKey;
  activeStreamKey = key;
  try {
    return run();
  } finally {
    activeStreamKey = previous;
  }
}
// Same binding serves the write and end rendezvous: whichever runs first
// pairs the response to the stream key it ran under.
const bindStreamKey = (response) => {
  if (activeStreamKey !== undefined && !streamKeys.has(response))
    streamKeys.set(response, activeStreamKey);
};

// Chat invalidation streams do not pass through hub.subscribe: their closes
// land on the controller sink directly, so observe them at the service edge.
const originalConnectChatInvalidations = events.connectChatInvalidations;
events.connectChatInvalidations = function (...args) {
  const ownerIndex = ownerIndexForUser(args[0]?.userId);
  const sink = args[1];
  // Ungated: the service reason must be attributed even without an owner
  // index (z-burst never sets owners); the index only feeds revoked detail.
  // `sink` doubles as the stream key for the first-reason-wins rule.
  if (sink && typeof sink === 'object')
    args[1] = {
      ...sink,
      write: (frame) => withStreamKey(sink, () => sink.write(frame)),
      close: async (reason) => {
        closeCounters.recordClose({
          kind: 'invalidation',
          reason,
          ownerIndex,
          stream: sink,
          nowMs: Date.now(),
        });
        // The service close reaches response.end() under the stream key:
        // the end rendezvous binds a stream that never wrote.
        return withStreamKey(sink, () => sink.close(reason));
      },
    };
  return Reflect.apply(originalConnectChatInvalidations, this, args);
};

const originalTenantWithTenant = events.database.withTenant;
events.database.withTenant = function (...args) {
  const ownerIndex = ownerIndexForUser(args[0]?.userId);
  return observeCall(
    this,
    originalTenantWithTenant,
    args,
    ownerIndex,
    () => undefined,
    (error, index) => countTenantTransactionError(error, index),
  );
};

// Test-only (LEXON_LOAD_METRICS=1): count open SSE response streams (run
// streams and chat invalidation streams), not registry leases. Every counted
// close is classified by writableFinished — a finished response was ended
// server-side, an unfinished one is a client abort — unless the service
// close already named this stream's reason (first reason wins). The path
// prefix selects the stream kind and is dropped immediately (K3: no ids).
// `bindStreamKey` pairs on the first response.write and again on
// response.end — the write and end rendezvous use the same stream key.
observeSseResponses(
  sseCounter,
  ServerResponse.prototype,
  (response) => {
    const url = response.req?.url ?? '';
    const kind = url.startsWith('/api/runs/')
      ? 'run'
      : url.startsWith('/api/chats/events')
        ? 'invalidation'
        : undefined;
    if (!kind) return;
    closeCounters.recordResponseClose({
      kind,
      stream: streamKeys.get(response),
      finished: response.writableFinished,
      nowMs: Date.now(),
    });
  },
  bindStreamKey,
  bindStreamKey,
);

const originalRenew = registry.renew;
registry.renew = function (...args) {
  const ownerIndex = ownerIndexForUser(args[0]?.userId);
  return observeCall(
    this,
    originalRenew,
    args,
    ownerIndex,
    (lease, index) => {
      // The ownerIndex-free tally is the run kind's only early-close
      // evidence: evicted/shutdown flatten to 'revoked' at the hub
      // subscription boundary, so the aggregate separates the hypotheses.
      closeCounters.noteRenewOutcome(lease ? 'succeeded' : 'missing');
      countCause(index, 'renewal', lease ? 'succeeded' : 'missing');
    },
    (_error, index) => {
      closeCounters.noteRenewOutcome('rejected');
      countCause(index, 'renewal', 'rejected');
      // A rejected renew reaches `close('revoked')` through the service's
      // renewal catch — record the cause so that close is not opaque.
      closeCounters.noteRenewRejected(index, Date.now());
    },
  );
};

const originalRevalidation = events.revalidation;
Object.defineProperty(events, 'revalidation', {
  configurable: true,
  writable: true,
  value: {
    assert(...args) {
      const ownerIndex = ownerIndexForUser(args[0]?.userId);
      return observeCall(
        originalRevalidation,
        originalRevalidation.assert,
        args,
        ownerIndex,
        (_value, index) => {
          closeCounters.noteRevalidationOutcome('succeeded');
          countCause(index, 'revalidation', 'succeeded');
        },
        (error, index) => {
          const outcome =
            error instanceof IdentityError && error.code === 'AUTH_REQUIRED'
              ? 'authRequired'
              : error instanceof IdentityError &&
                  error.code === 'AUTH_2FA_REQUIRED'
                ? 'auth2faRequired'
                : error instanceof IdentityError &&
                    error.code === 'AUTH_UNAVAILABLE'
                  ? 'authUnavailable'
                  : 'other';
          closeCounters.noteRevalidationOutcome(outcome);
          countCause(index, 'revalidation', outcome);
          // closesStream() closes on 401/403/404 only; those statuses are the
          // cause a following `revoked` close attributes to.
          const status =
            error instanceof IdentityError
              ? error.status
              : error instanceof HttpException
                ? error.getStatus()
                : undefined;
          if (status === 401 || status === 403 || status === 404)
            closeCounters.noteRevalidationCloseError(
              index,
              String(status),
              Date.now(),
            );
        },
      );
    },
  },
});

const originalExistsForOwnedChat = events.runs.existsForAccessibleChat;
events.runs.existsForAccessibleChat = function (...args) {
  const ownerIndex = ownerIndexForUser(args[2]);
  return observeCall(
    this,
    originalExistsForOwnedChat,
    args,
    ownerIndex,
    (exists, index) => {
      countCause(index, 'ownership', exists ? 'present' : 'missing');
      // A missing ownership row throws NotFoundException upstream → `revoked`.
      if (!exists) closeCounters.noteOwnershipMissing(index, Date.now());
    },
    (_error, index) => {
      countCause(index, 'ownership', 'errors');
    },
  );
};

const originalAuthorizedChatSnapshot = events.runs.authorizedChatSnapshot;
events.runs.authorizedChatSnapshot = function (...args) {
  const ownerIndex = ownerIndexForUser(args[2]);
  return observeCall(
    this,
    originalAuthorizedChatSnapshot,
    args,
    ownerIndex,
    (snapshot, index) => {
      countCause(index, 'snapshot', snapshot ? 'present' : 'missing');
      // A missing snapshot fails the resync reload → `revoked`.
      if (!snapshot) closeCounters.noteSnapshotMissing(index, Date.now());
    },
    (_error, index) => {
      countCause(index, 'snapshot', 'errors');
    },
  );
};
const activeReaderEntries = new Set();
const activeReaderOwners = new Map();
let activeHubSubscriptions = 0;
const activeHubSubscriptionsByOwner = [0, 0];
const activeReaderSubscriptionsByOwner = [0, 0];
const closeReasons = {
  evicted: 0,
  revoked: 0,
  slowClient: 0,
  shutdown: 0,
  normal: 0,
};
const closeCounters = createCloseCounters();

function ownerIndexForStreamKey(key) {
  const runId = /:\{run-streams\}:([0-9a-f-]{36}):events$/iu.exec(key)?.[1];
  return runId === undefined ? undefined : loadRunOwnerIndex.get(runId);
}

const originalReaderAdd = reader.add.bind(reader);
const originalReaderRemove = reader.remove.bind(reader);
reader.add = (subscription) => {
  if (!activeReaderEntries.has(subscription)) {
    activeReaderEntries.add(subscription);
    const ownerIndex = ownerIndexForStreamKey(subscription.key);
    if (ownerIndex !== undefined) {
      activeReaderOwners.set(subscription, ownerIndex);
      activeReaderSubscriptionsByOwner[ownerIndex] += 1;
    }
  }
  return originalReaderAdd(subscription);
};
reader.remove = (subscription) => {
  if (activeReaderEntries.delete(subscription)) {
    const ownerIndex = activeReaderOwners.get(subscription);
    if (ownerIndex !== undefined) {
      activeReaderOwners.delete(subscription);
      activeReaderSubscriptionsByOwner[ownerIndex] -= 1;
    }
  }
  return originalReaderRemove(subscription);
};
const originalHubSubscribe = hub.subscribe.bind(hub);
hub.subscribe = async (...args) => {
  activeHubSubscriptions += 1;
  const ownerIndex = ownerIndexForStreamKey(String(args[0]));
  if (ownerIndex !== undefined) activeHubSubscriptionsByOwner[ownerIndex] += 1;
  let counted = true;
  const finish = () => {
    if (!counted) return;
    counted = false;
    activeHubSubscriptions -= 1;
    if (ownerIndex !== undefined)
      activeHubSubscriptionsByOwner[ownerIndex] -= 1;
  };
  try {
    const sink = args[2];
    const observedSink = new Proxy(sink, {
      get(target, property, receiver) {
        if (property === 'write')
          return (frame) =>
            withStreamKey(sink, () =>
              Reflect.get(target, 'write', target).call(target, frame),
            );
        if (property !== 'close')
          return Reflect.get(target, property, receiver);
        return async (reason) => {
          // Ungated: the service reason must be attributed even without an
          // owner index (z-burst never sets owners); the index only feeds
          // revoked detail. `sink` doubles as the stream key for the
          // first-reason-wins rule.
          const reasonName =
            reason === 'slow-client'
              ? 'slowClient'
              : reason === undefined
                ? 'normal'
                : reason;
          if (Object.hasOwn(closeReasons, reasonName))
            closeReasons[reasonName] += 1;
          closeCounters.recordClose({
            kind: 'run',
            reason,
            ownerIndex,
            stream: sink,
            nowMs: Date.now(),
          });
          // The service close reaches response.end() under the stream key:
          // the end rendezvous binds a stream that never wrote.
          return withStreamKey(sink, () =>
            Reflect.get(target, property, target).call(target, reason),
          );
        };
      },
    });
    const subscription = await originalHubSubscribe(
      args[0],
      args[1],
      observedSink,
      ...args.slice(3),
    );
    return {
      close: async () => {
        try {
          await subscription.close();
        } finally {
          finish();
        }
      },
      ...(subscription.revoke
        ? {
            revoke: async () => {
              try {
                await subscription.revoke?.();
              } finally {
                finish();
              }
            },
          }
        : {}),
    };
  } catch (error) {
    finish();
    throw error;
  }
};

const leaseCounts = `
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local result = {}
for index = 1, 3, 2 do
  local ownerCount = 0
  local members = redis.call('ZRANGE', KEYS[index], 0, -1)
  for _, member in ipairs(members) do
    local value = redis.call('HGET', KEYS[index + 1], member)
    local _, _, expiry = string.match(value or '', '^([^|]+)|([^|]+)|(%d+)$')
    if expiry and tonumber(expiry) > now then ownerCount = ownerCount + 1 end
  end
  table.insert(result, ownerCount)
end
return result
`;
const streamLengths = `
return { redis.call('XLEN', KEYS[1]), redis.call('XLEN', KEYS[2]) }
`;
async function snapshot() {
  if (owners.length !== 2) throw new Error('Owners are not configured');
  const activeLeasesByOwner = (
    await observer.eval(
      leaseCounts,
      4,
      ...owners.flatMap((owner) => [
        `${config.queuePrefix}:{sse-connections}:${owner}`,
        `${config.queuePrefix}:{sse-connections}:${owner}:owners`,
      ]),
    )
  ).map(Number);
  const byPurpose = Object.fromEntries(purposes.map((purpose) => [purpose, 0]));
  const clientList = String(await observer.client('LIST'));
  const lines = clientList.split('\n').filter(Boolean);
  const observerLine = lines.find(
    (line) => Number(/(?:^| )id=(\d+)/u.exec(line)?.[1]) === observerClientId,
  );
  const observerAddress = observerLine
    ? /(?:^| )addr=([^ ]+)/u.exec(observerLine)?.[1]
    : undefined;
  const observerIp = observerAddress
    ? observerAddress.startsWith('[')
      ? observerAddress.slice(1, observerAddress.indexOf(']'))
      : observerAddress.slice(0, observerAddress.lastIndexOf(':'))
    : undefined;
  if (!observerIp) throw new Error('Cannot identify API Valkey clients');
  for (const line of lines) {
    const address = /(?:^| )addr=([^ ]+)/u.exec(line)?.[1];
    const ip = address
      ? address.startsWith('[')
        ? address.slice(1, address.indexOf(']'))
        : address.slice(0, address.lastIndexOf(':'))
      : undefined;
    if (ip !== observerIp) continue;
    if (!line) continue;
    const name = /(?:^| )name=([^ ]*)/u.exec(line)?.[1] ?? '';
    const purpose =
      name === 'lexon-load-control-observer'
        ? 'control'
        : /^lexon-load-(reader|limiter|control|queue|auth|notifications|other|health)-/u.exec(
            name,
          )?.[1];
    byPurpose[purpose ?? (name ? 'other' : 'health')] += 1;
  }
  const cpu = process.cpuUsage();
  return {
    apiContainerPid: process.pid,
    activeSubscriptions: activeHubSubscriptions,
    activeSubscriptionsByOwner: [...activeHubSubscriptionsByOwner],
    activeLeases: activeLeasesByOwner.reduce(
      (total, count) => total + count,
      0,
    ),
    activeLeasesByOwner,
    readerSubscriptions: activeReaderEntries.size,
    readerSubscriptionsByOwner: [...activeReaderSubscriptionsByOwner],
    readerConnections: byPurpose.reader,
    closeReasons: { ...closeReasons },
    closeBreakdown: closeCounters.snapshot(),
    valkeyClientsByPurpose: byPurpose,
    causeCounters: causeCounters.map((counter) => ({
      renewal: { ...counter.renewal },
      revalidation: { ...counter.revalidation },
      ownership: { ...counter.ownership },
      snapshot: { ...counter.snapshot },
      tenantTransaction: { ...counter.tenantTransaction },
      connect: {
        entered: counter.connect.entered,
        errors: { ...counter.connect.errors },
      },
    })),
    preServiceGetEvents: {
      total: preServiceGetEvents.total,
      byFailure: { ...preServiceGetEvents.byFailure },
      authTransactions: {
        entered: authTransactionObservation.entered,
        succeeded: authTransactionObservation.succeeded,
        errors: { ...authTransactionObservation.errors },
        durationBuckets: { ...authTransactionObservation.durationBuckets },
      },
    },
    apiMemoryBytes: process.memoryUsage().rss,
    apiCpuMicros: cpu.user + cpu.system,
    config: {
      perUserSseLimit: config.chat.maxConnectionsPerUser,
      globalRunCap: config.ai.maxActive,
      perOrganizationRunCap: config.ai.maxActivePerOrg,
    },
  };
}

await rm(socketPath, { force: true });
// Staged-setup diagnostics: the spec synchronizes on observable state per
// link of the dispatch chain (run row + outbox dispatch, BullMQ job, worker
// registration), so a stall is attributable to exactly one link.
let diagnosticsClient;
let diagnosticsClientReady = false;
let diagnosticsQueue;
async function runDiagnostics(runId) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
      runId,
    )
  )
    throw new Error('Invalid run identity');
  if (!diagnosticsClientReady) {
    // The app role's row-level security hides tenant rows without session
    // claims, so diagnostics read through the migrator role (test-only
    // credential, injected by compose.chat-load.yml).
    diagnosticsClient = new pg.Client({
      connectionString:
        process.env.DATABASE_MIGRATOR_URL ?? config.database.appUrl,
      connectionTimeoutMillis: 3000,
    });
    await diagnosticsClient.connect();
    diagnosticsClientReady = true;
  }
  const jobId = stepJobId(runId, 1);
  const [runRows, outboxRows] = await Promise.all([
    diagnosticsClient.query(
      'SELECT status, created_at AS "createdAt" FROM app.ai_runs WHERE id=$1',
      [runId],
    ),
    diagnosticsClient.query(
      `SELECT type, sent_at AS "sentAt", claim_token AS "claimToken",
        next_attempt_at AS "nextAttemptAt", last_error_code AS "lastErrorCode"
       FROM ops.outbox WHERE id=$1`,
      [jobId],
    ),
  ]);
  diagnosticsQueue ??= new Queue('ai-interactive', {
    connection: { url: config.valkey.queueUrl, maxRetriesPerRequest: null },
    prefix: config.queuePrefix,
  });
  const job = await diagnosticsQueue.getJob(jobId).catch(() => undefined);
  const jobState = job
    ? await job.getState().catch(() => 'unknown')
    : 'missing';
  return {
    runId,
    jobId,
    run: runRows.rows[0] ?? null,
    outbox: outboxRows.rows[0]
      ? {
          type: outboxRows.rows[0].type,
          dispatched: outboxRows.rows[0].sentAt !== null,
          sentAt: outboxRows.rows[0].sentAt,
          claimed: outboxRows.rows[0].claimToken !== null,
          lastErrorCode: outboxRows.rows[0].lastErrorCode,
        }
      : null,
    job: { id: jobId, state: jobState },
  };
}

const control = createServer((socket) => {
  socket.setEncoding('utf8');
  socket.setTimeout(5000, () => socket.destroy());
  let buffer = '';
  socket.on('data', async (chunk) => {
    buffer += chunk;
    if (buffer.length > 16_384) return socket.destroy();
    if (!buffer.includes('\n')) return;
    try {
      const request = JSON.parse(buffer.split('\n')[0]);
      if (request.op === 'ready') {
        socket.end('{"ready":true}\n');
        return;
      }
      if (request.op === 'set-owners') {
        if (
          !Array.isArray(request.userIds) ||
          request.userIds.length !== 2 ||
          request.userIds.some(
            (id) =>
              typeof id !== 'string' ||
              !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
                id,
              ),
          )
        )
          throw new Error('Invalid owner identities');
        owners.splice(0, owners.length, ...request.userIds);
        socket.end('{"ok":true}\n');
        return;
      }
      if (
        request.op === 'set-load-runs' &&
        Array.isArray(request.runIds) &&
        request.runIds.length === 2 &&
        request.runIds.every(
          (id) =>
            typeof id === 'string' &&
            /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
              id,
            ),
        )
      ) {
        loadRunOwnerIndex.clear();
        request.runIds.forEach((id, index) => loadRunOwnerIndex.set(id, index));
        causeCounters = newCauseCounters();
        preServiceGetEvents.total = 0;
        preServiceGetEvents.byFailure = {};
        authTransactionObservation.entered = 0;
        authTransactionObservation.succeeded = 0;
        authTransactionObservation.errors = {};
        authTransactionObservation.durationBuckets = {};
        activeHubSubscriptionsByOwner.fill(0);
        activeReaderSubscriptionsByOwner.fill(0);
        Object.keys(closeReasons).forEach((reason) => {
          closeReasons[reason] = 0;
        });
        closeCounters.reset(Date.now());
        socket.end('{"ok":true}\n');
        return;
      }
      if (request.op === 'burst-metrics') {
        // The control reply is capped at 16 KiB, so send the p95, not every
        // sample.
        const { waitingMax, waitMs } = poolMetrics.snapshot();
        const value = {
          waitingMax,
          waitP95Ms: percentile(waitMs, 0.95),
          waitCount: waitMs.length,
          peakRssBytes,
          sse: sseCounter.snapshot(),
          closeReasons: closeCounters.snapshot(),
          causes: closeCounters.causes(),
        };
        if (request.reset === true) {
          poolMetrics.reset();
          sseCounter.reset();
          peakRssBytes = 0;
          closeCounters.begin(Date.now());
        }
        socket.end(JSON.stringify(value) + '\n');
        return;
      }
      if (request.op === 'snapshot') {
        socket.end(JSON.stringify(await snapshot()) + '\n');
        return;
      }
      if (
        request.op === 'stream-lengths' &&
        Array.isArray(request.runIds) &&
        request.runIds.length === 2 &&
        request.runIds.every(
          (id) =>
            typeof id === 'string' &&
            /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
              id,
            ),
        )
      ) {
        const lengths = await observer.eval(
          streamLengths,
          2,
          ...request.runIds.map(
            (id) => `${config.queuePrefix}:{run-streams}:${id}:events`,
          ),
        );
        socket.end(JSON.stringify(lengths.map(Number)) + '\n');
        return;
      }
      if (
        request.op === 'run-diagnostics' &&
        typeof request.runId === 'string'
      ) {
        socket.end(JSON.stringify(await runDiagnostics(request.runId)) + '\n');
        return;
      }
      if (request.op === 'close-runs') {
        if (
          !Array.isArray(request.runIds) ||
          request.runIds.length > 2 ||
          request.runIds.some(
            (id) =>
              typeof id !== 'string' ||
              !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
                id,
              ),
          )
        )
          throw new Error('Invalid run identities');
        await Promise.all(request.runIds.map((id) => events.closeRun(id)));
        socket.end('{"ok":true}\n');
        return;
      }
      throw new Error('Invalid control operation');
    } catch {
      socket.end('{"error":"invalid chat load control request"}\n');
    }
  });
});
await new Promise((resolve, reject) => {
  control.once('error', reject);
  control.listen(socketPath, resolve);
});
await chmod(socketPath, 0o600);

let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  await new Promise((resolve) => control.close(resolve));
  await diagnosticsQueue?.close().catch(() => undefined);
  await diagnosticsClient?.end().catch(() => undefined);
  diagnosticsClientReady = false;
  await observer.quit().catch(() => undefined);
  await registry.close().catch(() => undefined);
  await rm(socketPath, { force: true });
}
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => {
    void close().catch(() => {
      process.exitCode = 1;
    });
  });
