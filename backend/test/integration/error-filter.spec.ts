import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createTestApi, apiHeaders } from '../setup/test-api.js';
import { createAuthEnvironment } from '../setup/auth-environment.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';

interface ResponseWriteEvent {
  method: 'end' | 'send' | 'json';
  path: string;
  requestId: string;
  headersSent: boolean;
  writableEnded: boolean;
  errorCode?: string;
}

// C1 task 1 reproduction: the conditional chat browse used while polling a
// matter/chat must produce exactly one terminal write. A framework or error
// filter write after `end()` is the production ERR_HTTP_HEADERS_SENT defect.
test('a conditional chat 304 has no second framework or error-filter write', async ({
  services,
}) => {
  const writes: ResponseWriteEvent[] = [];
  const app = await createTestApi(
    loadRuntimeConfig(
      'api',
      createAuthEnvironment(services, '/tmp/lexon-c1-error-filter-health.json'),
    ),
    (instance) => {
      const express = instance as {
        use: (middleware: never) => void;
      };
      express.use(((
        request: {
          originalUrl?: string;
          url?: string;
          headers?: Record<string, string | string[] | undefined>;
        },
        response: never,
        next: () => void,
      ) => {
        const res = response as {
          end: (...args: unknown[]) => unknown;
          send: (...args: unknown[]) => unknown;
          json: (...args: unknown[]) => unknown;
          headersSent: boolean;
          writableEnded: boolean;
        };
        for (const method of ['end', 'send', 'json'] as const) {
          const original = res[method].bind(res);
          res[method] = (...args: unknown[]) => {
            const event: ResponseWriteEvent = {
              method,
              path: request.originalUrl ?? request.url ?? '',
              requestId: String(request.headers?.['x-request-id'] ?? ''),
              headersSent: res.headersSent,
              writableEnded: res.writableEnded,
            };
            writes.push(event);
            try {
              return original(...args);
            } catch (error) {
              if (
                error instanceof Error &&
                'code' in error &&
                typeof error.code === 'string'
              )
                event.errorCode = error.code;
              throw error;
            }
          };
        }
        next();
      }) as never);
    },
  );
  try {
    await app.listen(0, '127.0.0.1');
    const origin = await app.getUrl();
    const headers = await apiHeaders(app);
    const chatId = randomUUID();
    const created = await fetch(`${origin}/api/chats`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        chatId,
        userMessageId: randomUUID(),
        requestId: randomUUID(),
        text: 'headers-sent reproduction',
        effort: 'high',
      }),
    });
    expect(created.status).toBe(201);

    const first = await fetch(`${origin}/api/chats/${chatId}`, {
      headers: { ...headers, 'x-request-id': 'c1-initial-read' },
    });
    expect(first.status).toBe(200);
    const etag = first.headers.get('etag');
    expect(etag).toBeTruthy();
    const notModified = await fetch(`${origin}/api/chats/${chatId}`, {
      headers: {
        ...headers,
        'if-none-match': etag!,
        'x-request-id': 'c1-conditional-read',
      },
    });

    expect(notModified.status).toBe(304);
    expect(await notModified.text()).toBe('');

    const assertSingle304Write = (path: string, requestId: string) => {
      const terminalWrites = writes.filter(
        (event) => event.path === path && event.requestId === requestId,
      );
      expect(terminalWrites.map((event) => event.errorCode)).not.toContain(
        'ERR_HTTP_HEADERS_SENT',
      );
      const endCount = terminalWrites.filter(
        (event) => event.method === 'end',
      ).length;
      expect(endCount).toBe(1);
      const firstEnd = terminalWrites.findIndex(
        (event) => event.method === 'end',
      );
      expect(terminalWrites.slice(firstEnd + 1)).toEqual([]);
    };
    assertSingle304Write(`/api/chats/${chatId}`, 'c1-conditional-read');

    const projectCreated = await fetch(`${origin}/api/projects`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'headers-sent matter' }),
    });
    expect(projectCreated.status).toBe(201);
    const project = (await projectCreated.json()) as { id: string };
    for (const route of [
      `/api/projects/${project.id}/documents`,
      '/api/library/personal/files/documents',
    ] as const) {
      const firstList = await fetch(`${origin}${route}`, { headers });
      expect(firstList.status).toBe(200);
      const listEtag = firstList.headers.get('etag');
      expect(listEtag).toBeTruthy();
      const requestId = `c1-conditional-${route.includes('projects') ? 'matter' : 'library'}`;
      const conditional = await fetch(`${origin}${route}`, {
        headers: {
          ...headers,
          'if-none-match': listEtag!,
          'x-request-id': requestId,
        },
      });
      expect(conditional.status).toBe(304);
      expect(await conditional.text()).toBe('');
      assertSingle304Write(route, requestId);
    }
  } finally {
    await app.close();
  }
});
