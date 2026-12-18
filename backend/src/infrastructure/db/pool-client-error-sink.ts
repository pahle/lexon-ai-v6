import type { ClientBase, PoolConfig } from 'pg';

/**
 * pg-pool detaches its own idle-client error listener while a client is
 * checked out. A database restart or forced backend termination can therefore
 * otherwise surface as an unhandled EventEmitter error and kill the whole
 * runtime. The sink is intentionally permanent for the client lifetime; in-
 * flight queries still reject through pg's normal query error path.
 */
export function withPoolClientErrorSink<T extends PoolConfig>(config: T): T {
  const onConnect = config.onConnect;
  return {
    ...config,
    onConnect: (client: ClientBase) => {
      client.on('error', () => undefined);
      onConnect?.(client);
    },
  };
}
