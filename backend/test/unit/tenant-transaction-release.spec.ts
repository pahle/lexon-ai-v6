import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

class MockClient extends EventEmitter {
  connect = vi.fn(() => Promise.resolve());
  end = vi.fn(() => Promise.resolve());
  query = vi.fn();
  release = vi.fn((error?: Error) => {
    if (error) queueMicrotask(() => this.emit('end'));
  });
}

const client = new MockClient();
const advisoryClient = new MockClient();

vi.mock('pg', () => ({
  Client: class {
    constructor() {
      return advisoryClient;
    }
  },
  Pool: class {
    on() {}
    connect() {
      return Promise.resolve(client);
    }
  },
}));

const { TenantDatabase } = await import('../../src/infrastructure/db/index.js');

const ctx = { orgId: '00000000-0000-4000-8000-000000000001' };

describe('withTenant connection release', () => {
  beforeEach(() => {
    client.query.mockReset();
    client.release.mockReset();
  });

  it('destroys the connection when ROLLBACK fails so no open transaction or tenant context is reused', async () => {
    client.query.mockImplementation((sql: string) =>
      sql === 'ROLLBACK'
        ? Promise.reject(new Error('connection lost'))
        : Promise.resolve({ rows: [], rowCount: 0 }),
    );
    const database = new TenantDatabase({
      appUrl: 'postgres://unused',
      poolMax: 1,
      statementTimeoutMs: 1000,
    });

    await expect(
      database.withTenant(ctx, () =>
        Promise.reject(new Error('handler failed')),
      ),
    ).rejects.toThrow('handler failed');

    expect(client.release).toHaveBeenCalledTimes(1);
    expect(client.release.mock.calls[0]?.[0]).toBeInstanceOf(Error);
  });

  it('returns a healthy connection to the pool after a successful ROLLBACK', async () => {
    client.query.mockResolvedValue({ rows: [], rowCount: 0 });
    const database = new TenantDatabase({
      appUrl: 'postgres://unused',
      poolMax: 1,
      statementTimeoutMs: 1000,
    });

    await expect(
      database.withTenant(ctx, () =>
        Promise.reject(new Error('handler failed')),
      ),
    ).rejects.toThrow('handler failed');

    expect(client.release).toHaveBeenCalledTimes(1);
    expect(client.release.mock.calls[0]?.[0]).toBeUndefined();
  });

  it('activates idle timeout cleanup with a public ROLLBACK before error release', async () => {
    client.query.mockResolvedValue({ rows: [], rowCount: 0 });
    const database = new TenantDatabase({
      appUrl: 'postgres://unused',
      poolMax: 1,
      statementTimeoutMs: 1000,
    });

    await expect(
      database.withTenant(ctx, () => new Promise(() => undefined), {
        timeoutMs: 5,
      }),
    ).rejects.toThrow('Tenant transaction timed out');

    expect(client.query.mock.calls.map(([sql]) => sql)).toContain('ROLLBACK');
    expect(client.release).toHaveBeenCalledTimes(1);
    expect(client.release.mock.calls[0]?.[0]).toBeInstanceOf(Error);
  });
  it('handles an advisory-lock connection error instead of emitting it unhandled', async () => {
    advisoryClient.query.mockResolvedValue({
      rows: [{ locked: true }],
      rowCount: 1,
    });
    const database = new TenantDatabase({
      appUrl: 'postgres://unused',
      poolMax: 1,
      statementTimeoutMs: 1000,
    });
    const operation = database.withAdvisoryLock('usage-test', () =>
      Promise.resolve('ok'),
    );
    expect(advisoryClient.listenerCount('error')).toBeGreaterThan(0);
    advisoryClient.emit(
      'error',
      new Error('Connection terminated unexpectedly'),
    );
    await expect(operation).rejects.toThrow(
      'Connection terminated unexpectedly',
    );
  });
  it('handles a checked-out connection error even without a tenant timeout', async () => {
    let connectionDown = false;
    client.query.mockImplementation((sql: string) =>
      connectionDown && sql === 'COMMIT'
        ? Promise.reject(new Error('commit failed'))
        : Promise.resolve({ rows: [], rowCount: 0 }),
    );
    const database = new TenantDatabase({
      appUrl: 'postgres://unused',
      poolMax: 1,
      statementTimeoutMs: 1000,
    });
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const operation = database.withTenant(ctx, () => gate);
    await vi.waitFor(() => {
      expect(client.listenerCount('error')).toBeGreaterThan(0);
    });
    connectionDown = true;
    client.emit('error', new Error('Connection terminated unexpectedly'));
    finish();
    await expect(operation).rejects.toThrow(
      'Connection terminated unexpectedly',
    );
  });
});
