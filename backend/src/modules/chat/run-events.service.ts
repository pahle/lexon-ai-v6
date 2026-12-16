import { AsyncResource } from 'node:async_hooks';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  ChatInvalidationEventSchema,
  type ChatIdentityFallbackEvent,
  type ChatSnapshot,
  type ChatStreamRecoveryMode,
} from '@lexon/contracts';
import {
  IdentityError,
  RUN_SSE_REVALIDATION,
  RevalidationCache,
  RunAuthorizationService,
  type RunActor,
  type VerifiedIdentity,
} from '../identity-access/index.js';
import {
  AiRunRepository,
  ChatRepository,
  type ChatTitleNotification,
  TenantDatabase,
} from '../../infrastructure/db/index.js';
import {
  SseConnectionRegistry,
  type SseConnectionLease,
} from '../../infrastructure/queue/sse-connection-registry.js';
import {
  StreamHub,
  type SseSink,
  type Subscription,
} from '../../infrastructure/queue/stream-hub.js';
import { CancelSignals } from '../../infrastructure/queue/cancel-signals.js';
import { redactRunStreamEventForReader } from '../../infrastructure/queue/run-stream-parts.js';

const PROCESS_ID = randomUUID();
const MAX_PENDING_TITLE_INVALIDATIONS = 64;
const TITLE_INVALIDATION_HEARTBEAT_MS = 15_000;
const TITLE_INVALIDATION_DRAIN_MS = 5000;
const REVALIDATION_INTERVAL_MS = 5000;
interface AuthorizationCheck {
  expiresAt: number;
  readonly pending: Promise<void>;
  cleanup?: ReturnType<typeof setTimeout>;
}

const authorizationCache = new Map<string, AuthorizationCheck>();

interface AuthorizedSnapshot {
  readonly snapshot: ChatSnapshot;
  readonly streamGeneration: number;
  readonly resumable: boolean;
  readonly readerView: boolean;
}

interface SnapshotRead {
  expiresAt: number;
  value: AuthorizedSnapshot | undefined;
  pending: Promise<AuthorizedSnapshot | undefined> | undefined;
  cleanup?: ReturnType<typeof setTimeout>;
}

const snapshotCache = new Map<string, SnapshotRead>();
const precheckSnapshotReads = new Map<
  string,
  Promise<AuthorizedSnapshot | undefined>
>();

function sharedPrecheckSnapshotRead(
  key: string,
  read: () => Promise<AuthorizedSnapshot | undefined>,
): Promise<AuthorizedSnapshot | undefined> {
  const existing = precheckSnapshotReads.get(key);
  if (existing) return existing;
  const pending = read().finally(() => {
    if (precheckSnapshotReads.get(key) === pending)
      precheckSnapshotReads.delete(key);
  });
  precheckSnapshotReads.set(key, pending);
  return pending;
}

async function sharedSnapshotRead(
  key: string,
  read: () => Promise<AuthorizedSnapshot | undefined>,
): Promise<AuthorizedSnapshot | undefined> {
  const existing = snapshotCache.get(key);
  if (existing?.pending) return existing.pending;
  if (existing && existing.expiresAt > Date.now()) return existing.value;
  const entry: SnapshotRead = {
    expiresAt: Number.POSITIVE_INFINITY,
    value: undefined,
    pending: undefined,
  };
  const pending = read()
    .then((value) => {
      entry.value = value;
      entry.expiresAt = Date.now() + 1000;
      entry.cleanup = setTimeout(() => {
        if (snapshotCache.get(key) === entry) snapshotCache.delete(key);
      }, 1000);
      entry.cleanup.unref();
      return value;
    })
    .catch((error: unknown) => {
      if (entry.cleanup) clearTimeout(entry.cleanup);
      if (snapshotCache.get(key) === entry) snapshotCache.delete(key);
      throw error;
    });
  entry.pending = pending;
  snapshotCache.set(key, entry);
  void pending.then(
    () => {
      entry.pending = undefined;
    },
    () => {
      entry.pending = undefined;
    },
  );
  return pending;
}

// Only a revoked session (401/403) or a lost ownership check closes a stream;
// an outage (AUTH_UNAVAILABLE, pool timeout) keeps it open for the next check.
function closesStream(error: unknown): boolean {
  return (
    error instanceof NotFoundException ||
    (error instanceof IdentityError &&
      (error.status === 401 || error.status === 403))
  );
}

interface RunSseRevalidation {
  assert(identity: VerifiedIdentity, orgId: string): Promise<void>;
}

class BoundedSemaphore {
  #active = 0;
  readonly #queued: Array<() => void> = [];

  constructor(private readonly limit: number) {
    if (!Number.isSafeInteger(limit) || limit < 1)
      throw new Error('Invalid semaphore limit');
  }

  async run<T>(operation: () => Promise<T>): Promise<T> {
    if (this.#active < this.limit) this.#active += 1;
    else await new Promise<void>((resolve) => this.#queued.push(resolve));
    try {
      return await operation();
    } finally {
      const next = this.#queued.shift();
      if (next) next();
      else this.#active -= 1;
    }
  }
}

@Injectable()
export class RunEventsService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly runs: AiRunRepository,
    private readonly authorization: RunAuthorizationService,
    private readonly hub: StreamHub,
    private readonly registry: SseConnectionRegistry,
    private readonly signals: CancelSignals,
    private readonly queuePrefix: string,
    private readonly connectionLimit: number,
    @Inject(RUN_SSE_REVALIDATION)
    private readonly revalidation: RunSseRevalidation,
    snapshotAdmissionLimit = 4,
  ) {
    this.#snapshotAdmission = new BoundedSemaphore(snapshotAdmissionLimit);
  }

  private readonly chats = new ChatRepository();

  // One single-flight cache for every stream's session assert in this process.
  readonly #revalidation = new RevalidationCache({ ttlMs: 1000 });
  #revalidate(identity: VerifiedIdentity, orgId: string): Promise<void> {
    return this.#revalidation.get(
      { userId: identity.userId, sessionId: identity.sessionId, orgId },
      () => this.revalidation.assert(identity, orgId),
    );
  }

  readonly #snapshotAdmission: BoundedSemaphore;

  readonly #local = new Map<
    string,
    {
      readonly runId?: string;
      readonly close: () => Promise<void>;
      readonly shutdown: () => Promise<void>;
    }
  >();

  async onModuleDestroy(): Promise<void> {
    await Promise.all(
      [...this.#local.values()].map(({ shutdown }) => shutdown()),
    );
    await this.registry.close();
  }

  async closeRun(runId: string): Promise<void> {
    await Promise.all(
      [...this.#local.values()]
        .filter((connection) => connection.runId === runId)
        .map(({ close }) => close()),
    );
  }

  async connectChatInvalidations(
    actor: RunActor,
    sink: SseSink,
    identity: VerifiedIdentity,
    identityFallback?: ChatIdentityFallbackEvent,
  ): Promise<Subscription> {
    this.authorization.assertLiveActor(actor);
    const { orgId, userId } = actor;
    const connectionId = randomUUID();
    let lease: SseConnectionLease | undefined;
    try {
      const admitted = await this.registry.admit(
        userId,
        connectionId,
        PROCESS_ID,
        this.connectionLimit,
      );
      lease = admitted.lease;
      if (admitted.evicted?.processId === PROCESS_ID)
        await this.#local.get(admitted.evicted.connectionId)?.close();
    } catch {
      // The chat is known to be the caller's; a failed admission is an outage.
      throw new IdentityError('STREAM_UNAVAILABLE', 503);
    }

    let closed = false;
    let renewal: ReturnType<typeof setInterval> | undefined;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let unsubscribe: (() => Promise<void>) | undefined;
    let checkingLease = false;
    let delivering = false;
    let invalidateAll = false;
    const pendingChatIds = new Set<string>();
    const notificationScope = new AsyncResource(
      'LexonChatInvalidationSubscription',
    );
    const close = async (
      reason?: 'slow-client' | 'revoked' | 'shutdown' | 'evicted',
    ): Promise<void> => {
      if (closed) return;
      closed = true;
      if (renewal) clearInterval(renewal);
      if (heartbeat) clearInterval(heartbeat);
      this.#local.delete(connectionId);
      pendingChatIds.clear();
      invalidateAll = false;
      await unsubscribe?.().catch(() => undefined);
      notificationScope.emitDestroy();
      if (lease) await this.registry.release(lease).catch(() => false);
      if (reason) await sink.close(reason).catch(() => undefined);
    };
    this.#local.set(connectionId, {
      close: () => close('evicted'),
      shutdown: () => close('shutdown'),
    });

    const drainInvalidations = async () => {
      if (closed || delivering) return;
      delivering = true;
      try {
        while (!closed && (invalidateAll || pendingChatIds.size > 0)) {
          let chatId: string | null;
          if (invalidateAll) {
            invalidateAll = false;
            chatId = null;
          } else {
            const nextChatId = pendingChatIds.values().next().value;
            if (!nextChatId) break;
            pendingChatIds.delete(nextChatId);
            chatId = nextChatId;
          }
          try {
            await this.#revalidate(identity, orgId);
          } catch (error) {
            if (closesStream(error)) {
              await close('revoked');
              return;
            }
          }
          if (closed) return;
          // F6 §5 row 12: the audience was already resolved once at dispatch
          // (CancelSignals → ops.lexon_chat_notification_audience under
          // service claims) — this connection only receives chatIds it may
          // read, so no per-connection read predicate runs here.
          const event = ChatInvalidationEventSchema.parse({
            version: 1,
            type: 'chat.invalidated',
            chatId,
          });
          if (!sink.write({ data: JSON.stringify(event) })) {
            let drained = false;
            try {
              drained = await sink.drain(TITLE_INVALIDATION_DRAIN_MS);
            } catch {
              drained = false;
            }
            if (!drained) {
              await close('slow-client');
              return;
            }
          }
        }
      } catch {
        await close('revoked');
      } finally {
        delivering = false;
      }
    };
    const enqueueInvalidation = (notification: ChatTitleNotification) => {
      if (closed || notification.orgId !== orgId) return;
      if (notification.chatId === null) {
        invalidateAll = true;
        pendingChatIds.clear();
      } else if (!invalidateAll) {
        pendingChatIds.add(notification.chatId);
        if (pendingChatIds.size > MAX_PENDING_TITLE_INVALIDATIONS) {
          pendingChatIds.clear();
          invalidateAll = true;
        }
      }
      void drainInvalidations();
    };

    try {
      unsubscribe = await this.signals.subscribeChatTitleInvalidations(
        { orgId, userId },
        notificationScope.bind(enqueueInvalidation),
        notificationScope.bind(() => void close('revoked')),
      );
      if (closed) {
        await unsubscribe();
        throw new NotFoundException();
      }
      sink.write({ data: ': connected' });
      if (
        identityFallback &&
        !sink.write({ data: JSON.stringify(identityFallback) })
      ) {
        const drained = await sink
          .drain(TITLE_INVALIDATION_DRAIN_MS)
          .catch(() => false);
        if (!drained) {
          await close('slow-client');
          return { close: () => close() };
        }
      }
      heartbeat = setInterval(() => {
        if (closed || delivering || invalidateAll || pendingChatIds.size > 0)
          return;
        void (async () => {
          if (sink.write({ data: ': heartbeat' })) return;
          const drained = await sink
            .drain(TITLE_INVALIDATION_DRAIN_MS)
            .catch(() => false);
          if (!drained) await close('slow-client');
        })();
      }, TITLE_INVALIDATION_HEARTBEAT_MS);
      heartbeat.unref();
      // Lease renewal every 1 s; session revalidation every 5 s. Only a 401 or
      // 403 (revoked session) closes the stream: an outage keeps it open and
      // the next 5 s attempt decides. Revalidation runs outside the lease gate:
      // a slow session assert (e.g. a saturated auth pool) must not starve the
      // 1 s renewals — the 3 s lease would lapse and close a healthy stream.
      let lastRevalidation = Date.now();
      let revalidating = false;
      const revalidateSession = () => {
        if (closed || revalidating) return;
        revalidating = true;
        void (async () => {
          try {
            await this.#revalidate(identity, orgId);
          } catch (error) {
            if (closesStream(error)) return close('revoked');
          }
        })()
          .catch(() => undefined)
          .finally(() => {
            revalidating = false;
          });
      };
      renewal = setInterval(() => {
        if (closed || !lease || checkingLease) return;
        checkingLease = true;
        void (async () => {
          const current = await this.registry.renew(lease!);
          if (!current) return close('evicted');
          lease = current;
          if (Date.now() - lastRevalidation < REVALIDATION_INTERVAL_MS) return;
          lastRevalidation = Date.now();
          revalidateSession();
        })()
          .catch(() => close('revoked'))
          .finally(() => {
            checkingLease = false;
          });
      }, 1000);
      renewal.unref();
      return { close: () => close() };
    } catch (error) {
      await close();
      throw error;
    }
  }

  async connect(
    actor: RunActor,
    runId: string,
    lastEventId: string | undefined,
    sink: SseSink,
    identity: VerifiedIdentity,
    recoveryMode: ChatStreamRecoveryMode = 'incremental',
  ): Promise<Subscription> {
    this.authorization.assertLiveActor(actor);
    const orgId = actor.orgId;
    const userId = actor.userId;
    const snapshotKey = `${orgId}|${userId}|${runId}|${identity.channel}|${identity.sessionId}`;
    const readSnapshot = async () => {
      const value = await this.#snapshotAdmission.run(() =>
        this.database.withTenant(
          { orgId, userId },
          (tx) => this.runs.authorizedChatSnapshot(tx, runId, userId),
          { timeoutMs: 1000 },
        ),
      );
      return value ?? undefined;
    };
    let state = await sharedPrecheckSnapshotRead(snapshotKey, readSnapshot);
    if (!state) state = await readSnapshot();
    if (!state) throw new NotFoundException();
    const connectionId = randomUUID();
    let lease: SseConnectionLease | undefined;
    try {
      const admitted = await this.registry.admit(
        userId,
        connectionId,
        PROCESS_ID,
        this.connectionLimit,
      );
      lease = admitted.lease;
      if (admitted.evicted?.processId === PROCESS_ID)
        await this.#local.get(admitted.evicted.connectionId)?.close();
    } catch {
      // The chat is known to be the caller's; a failed admission is an outage.
      throw new IdentityError('STREAM_UNAVAILABLE', 503);
    }
    const streamKey = `${this.queuePrefix}:{run-streams}:${runId}:events`;
    let streamSubscription: Subscription | undefined;
    let unsubscribeCancel: (() => Promise<void>) | undefined;
    let unbindCancel: (() => void) | undefined;
    let closed = false;
    let renewingLease = false;
    let checkingAuthorization = false;
    const close = async (
      reason?: 'slow-client' | 'revoked' | 'shutdown' | 'evicted',
    ): Promise<void> => {
      if (closed) return;
      closed = true;
      if (renewal) clearInterval(renewal);
      this.#local.delete(connectionId);
      if (reason && streamSubscription?.revoke)
        await streamSubscription.revoke();
      else await streamSubscription?.close();
      await unsubscribeCancel?.();
      unbindCancel?.();
      if (lease) await this.registry.release(lease).catch(() => false);
      if (reason && streamSubscription) await sink.close(reason);
    };
    this.#local.set(connectionId, {
      runId,
      close: () => close('evicted'),
      shutdown: () => close('shutdown'),
    });
    const checkAuthorization = () => {
      if (closed || checkingAuthorization) return;
      checkingAuthorization = true;
      void (async () => {
        const key = `${userId}|${runId}|${identity.channel}|${identity.sessionId}`;
        let check = authorizationCache.get(key);
        if (!check || check.expiresAt <= Date.now()) {
          const entry: AuthorizationCheck = {
            expiresAt: Number.POSITIVE_INFINITY,
            pending: Promise.resolve(),
          };
          const pending = (async () => {
            await this.#revalidate(identity, orgId);
            const owned = await this.database.withTenant(
              { orgId, userId },
              (tx) => this.runs.existsForAccessibleChat(tx, runId, userId),
              { timeoutMs: 1000 },
            );
            if (!owned) throw new NotFoundException();
          })().then(() => {
            entry.expiresAt = Date.now() + 1000;
            entry.cleanup = setTimeout(() => {
              if (authorizationCache.get(key) === entry)
                authorizationCache.delete(key);
            }, 1000);
            entry.cleanup.unref();
          });
          Object.assign(entry, { pending });
          check = entry;
          authorizationCache.set(key, entry);
          void pending.catch(() => {
            if (entry.cleanup) clearTimeout(entry.cleanup);
            if (authorizationCache.get(key) === entry)
              authorizationCache.delete(key);
          });
        }
        await check.pending;
      })()
        .catch((error: unknown) => {
          if (closesStream(error)) return close('revoked');
        })
        .finally(() => {
          checkingAuthorization = false;
        });
    };
    // Lease renewal every 1 s; the session + ownership revalidation runs once
    // per REVALIDATION_INTERVAL_MS, same cadence as the invalidation stream.
    let lastRevalidation = Date.now();
    const renewal = setInterval(() => {
      const currentLease = lease;
      if (closed || !currentLease || renewingLease) return;
      renewingLease = true;
      void this.registry
        .renew(currentLease)
        .then((current) => {
          if (closed) return;
          if (!current) return close('evicted');
          lease = current;
          if (Date.now() - lastRevalidation < REVALIDATION_INTERVAL_MS) return;
          lastRevalidation = Date.now();
          checkAuthorization();
        })
        .catch(() => close('revoked'))
        .finally(() => {
          renewingLease = false;
        });
    }, 1000);
    renewal.unref();
    try {
      unbindCancel = this.signals.bind(runId, { orgId, userId });
      const unsubscribe = await this.signals.subscribeDeletion(runId, () => {
        void close('revoked');
      });
      if (closed) {
        await unsubscribe();
        unbindCancel?.();
        throw new NotFoundException();
      }
      unsubscribeCancel = unsubscribe;
      // The shared precheck snapshot is only a performance reuse. The race
      // fence remains per socket: after this connection's deletion revocation
      // subscription is active, prove access with a fresh inexpensive read.
      // A deletion or access loss between the shared snapshot and this point
      // therefore cannot slip through a precheck assembled before the
      // subscription existed. The fence is admission-bound as well, so connect
      // bursts cannot bypass the tenant-pool bound with cheap reads.
      const current = await this.#snapshotAdmission.run(() =>
        this.database.withTenant(
          { orgId, userId },
          (tx) => this.runs.existsForAccessibleChat(tx, runId, userId),
          { timeoutMs: 1000 },
        ),
      );
      if (!current || closed) {
        await close();
        throw new NotFoundException();
      }
      const reloadFallback = async () => {
        const refreshed = await sharedSnapshotRead(snapshotKey, async () => {
          await this.#revalidate(identity, orgId);
          const value = await this.#snapshotAdmission.run(() =>
            this.database.withTenant(
              { orgId, userId },
              (tx) => this.runs.authorizedChatSnapshot(tx, runId, userId),
              { timeoutMs: 1000 },
            ),
          );
          return value ?? undefined;
        });
        return refreshed
          ? {
              snapshot: refreshed.snapshot,
              streamGeneration: refreshed.streamGeneration,
              reload: reloadFallback,
            }
          : undefined;
      };
      const guardedSink: SseSink = {
        setRecoveryMode: (mode) => sink.setRecoveryMode?.(mode),
        write: (frame) => (closed ? false : sink.write(frame)),
        drain: async (timeoutMs) => {
          if (closed) return false;
          let drained: boolean;
          try {
            drained = await sink.drain(timeoutMs);
          } catch {
            return false;
          }
          if (!drained || closed) return false;
          try {
            const current = await this.#snapshotAdmission.run(() =>
              this.database.withTenant(
                { orgId, userId },
                (tx) => this.runs.authorizedChatSnapshot(tx, runId, userId),
                { timeoutMs: 1000 },
              ),
            );
            if (!current || closed) {
              await close('revoked');
              return false;
            }
            return true;
          } catch {
            await close('revoked');
            return false;
          }
        },
        close: (reason) => sink.close(reason),
      };
      streamSubscription = await this.hub.subscribe(
        streamKey,
        lastEventId,
        guardedSink,
        {
          snapshot: state.snapshot,
          streamGeneration: state.streamGeneration,
          reload: reloadFallback,
        },
        recoveryMode,
        // F6 §5 row 14: the per-run stream is shared bytes — a non-owner
        // subscriber gets every frame minus the operation payloads.
        state.readerView ? redactRunStreamEventForReader : undefined,
      );
      if (closed) {
        if (streamSubscription.revoke) await streamSubscription.revoke();
        else await streamSubscription.close();
        throw new NotFoundException();
      }
      return { close: () => close() };
    } catch (error) {
      await close();
      throw error;
    }
  }
}
