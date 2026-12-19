import { randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { test } from '../setup/file-services.js';
import { createTestApi, apiHeaders } from '../setup/test-api.js';
import { createAuthEnvironment } from '../setup/auth-environment.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';

function jsonLines(lines: readonly string[]): Array<Record<string, unknown>> {
  return lines.flatMap((line) => {
    try {
      return [JSON.parse(line) as Record<string, unknown>];
    } catch {
      return [];
    }
  });
}

// C1 task 3: error-status request logs are operational evidence. They must
// identify the method and parameterised route without leaking the URL query,
// filenames, prompts, or document content that passed through the request.
test('4xx request logs carry method and route template without request content', async ({
  services,
}) => {
  const lines: string[] = [];
  const original = process.stdout.write.bind(process.stdout);
  const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(((
    chunk: unknown,
    ...args: unknown[]
  ) => {
    const value = String(chunk);
    if (value.startsWith('{')) {
      lines.push(value);
      const callback = args.find((x) => typeof x === 'function') as
        (() => void) | undefined;
      callback?.();
      return true;
    }
    return original(chunk as string);
  }) as typeof process.stdout.write);
  let app: Awaited<ReturnType<typeof createTestApi>> | undefined;
  try {
    app = await createTestApi(
      loadRuntimeConfig(
        'api',
        createAuthEnvironment(services, '/tmp/lexon-c1-logging-health.json'),
      ),
    );
    await app.listen(0, '127.0.0.1');
    const origin = await app.getUrl();
    const headers = await apiHeaders(app);
    const queryCanary = `query-${randomUUID()}`;
    const filenameCanary = `secret-file-${randomUUID()}.pdf`;
    const documentCanary = `document-text-${randomUUID()}`;
    const invalidRequestId = randomUUID();
    const missingRequestId = randomUUID();
    const guardRequestId = randomUUID();
    const missingChatId = randomUUID();

    const invalid = await fetch(`${origin}/api/chats/search`, {
      method: 'POST',
      headers: {
        ...headers,
        'content-type': 'application/json',
        'x-request-id': invalidRequestId,
      },
      body: JSON.stringify({
        query: queryCanary,
        limit: 10,
        upload: { filename: filenameCanary, documentText: documentCanary },
      }),
    });
    expect(invalid.status).toBe(400);

    const missing = await fetch(
      `${origin}/api/chats/${missingChatId}?query=${queryCanary}&filename=${encodeURIComponent(filenameCanary)}`,
      { headers: { ...headers, 'x-request-id': missingRequestId } },
    );
    expect(missing.status).toBe(404);

    const guarded = await fetch(`${origin}/api/chats/${missingChatId}`, {
      headers: { 'x-request-id': guardRequestId },
    });
    expect(guarded.status).toBe(401);

    await expect.poll(() => jsonLines(lines).length).toBeGreaterThan(0);
    await expect
      .poll(() =>
        jsonLines(lines).some(
          (record) =>
            record.requestId === invalidRequestId && record.statusCode === 400,
        ),
      )
      .toBe(true);
    await expect
      .poll(() =>
        jsonLines(lines).some(
          (record) =>
            record.requestId === missingRequestId && record.statusCode === 404,
        ),
      )
      .toBe(true);

    const records = jsonLines(lines);
    const invalidCompletion = records.find(
      (record) =>
        record.requestId === invalidRequestId && record.statusCode === 400,
    );
    const invalidFailure = records.find(
      (record) =>
        record.requestId === invalidRequestId &&
        record.event === 'http_request_failed',
    );
    const missingCompletion = records.find(
      (record) =>
        record.requestId === missingRequestId && record.statusCode === 404,
    );
    const guardCompletion = records.find(
      (record) =>
        record.requestId === guardRequestId && record.statusCode === 401,
    );
    const missingFailure = records.find(
      (record) =>
        record.requestId === missingRequestId &&
        record.event === 'http_request_failed',
    );

    expect(invalidCompletion).toMatchObject({
      method: 'POST',
      routeTemplate: '/api/chats/search',
    });
    expect(invalidFailure).toMatchObject({
      method: 'POST',
      routeTemplate: '/api/chats/search',
    });
    expect(missingCompletion).toMatchObject({
      method: 'GET',
      routeTemplate: '/api/chats/:chatId',
    });
    expect(guardCompletion).toMatchObject({
      method: 'GET',
      routeTemplate: '/api/chats/:chatId',
    });
    expect(missingFailure).toMatchObject({
      method: 'GET',
      routeTemplate: '/api/chats/:chatId',
    });

    const serialized = lines.join('');
    expect(serialized).not.toContain(queryCanary);
    expect(serialized).not.toContain(filenameCanary);
    expect(serialized).not.toContain(documentCanary);
    expect(serialized).not.toContain(missingChatId);
  } finally {
    try {
      await app?.close();
    } finally {
      stdoutSpy.mockRestore();
    }
  }
});
