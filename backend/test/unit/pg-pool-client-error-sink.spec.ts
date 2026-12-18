import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { withPoolClientErrorSink } from '../../src/infrastructure/db/index.js';

describe('withPoolClientErrorSink', () => {
  it('keeps a permanent client error sink while preserving pool configuration', () => {
    const client = new EventEmitter();
    const onConnect = vi.fn();
    const config = withPoolClientErrorSink({
      connectionString: 'postgres://unused',
      max: 3,
      onConnect,
    });

    expect(config.connectionString).toBe('postgres://unused');
    expect(config.max).toBe(3);
    config.onConnect?.(client as never);

    expect(onConnect).toHaveBeenCalledWith(client);
    expect(client.listenerCount('error')).toBeGreaterThan(0);
    expect(() =>
      client.emit('error', new Error('Connection terminated unexpectedly')),
    ).not.toThrow();
  });
});
