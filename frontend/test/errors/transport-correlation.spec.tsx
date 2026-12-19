import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ChatClientError, chatClientError } from '../../src/lib/chat-errors';
import { createChatClient } from '../../src/lib/chat-client';
import {
  createIdentityClient,
  IdentityClientError,
} from '../../src/lib/identity-client';
import {
  createLibraryClient,
  LibraryClientError,
} from '../../src/lib/library-api';
import { parseJsonResponse, requestJson } from '../../src/lib/request-json';
import {
  PlatformApiError,
  platformConsoleApi,
} from '../../src/components/platform-console/api';

const chatId = '00000000-0000-4000-8000-000000000001';
const requestId = '3f9a2c1b-request-id';

type ClientOperation = {
  readonly name: string;
  readonly errorClass: new (...args: never[]) => Error;
  readonly validCode: string;
  readonly validStatus: number;
  readonly invoke: () => Promise<unknown>;
};

const operations: readonly ClientOperation[] = [
  {
    name: 'IdentityClientError',
    errorClass: IdentityClientError,
    validCode: 'AUTH_UNAVAILABLE',
    validStatus: 503,
    invoke: () => createIdentityClient({ baseUrl: '/api' }).identity(),
  },
  {
    name: 'ChatClientError',
    errorClass: ChatClientError,
    validCode: 'SERVICE_UNAVAILABLE',
    validStatus: 503,
    invoke: () => createChatClient({ baseUrl: '/api' }).get(chatId),
  },
  {
    name: 'LibraryClientError',
    errorClass: LibraryClientError,
    validCode: 'folder_depth_exceeded',
    validStatus: 422,
    invoke: () =>
      createLibraryClient({ baseUrl: '/api' }).treeLevel('personal', 'files'),
  },
  {
    name: 'PlatformApiError',
    errorClass: PlatformApiError,
    validCode: 'AUTH_UNAVAILABLE',
    validStatus: 503,
    invoke: () => platformConsoleApi.listAccounts({}),
  },
];

function errorResponse(
  operation: ClientOperation,
  options: { envelopeRequestId?: string; headerRequestId?: string },
): Response {
  return Response.json(
    {
      error: { code: operation.validCode, message: 'private upstream detail' },
      ...(options.envelopeRequestId
        ? { requestId: options.envelopeRequestId }
        : {}),
    },
    {
      status: operation.validStatus,
      headers: options.headerRequestId
        ? { 'x-request-id': options.headerRequestId }
        : {},
    },
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('transport failure normalization', () => {
  it('requestJson marks a rejection before any response as a network-offline transport failure', async () => {
    const unavailable = () =>
      Object.assign(new Error('unavailable'), {
        code: 'AUTH_UNAVAILABLE',
        status: 503,
      });
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      throw new TypeError('network implementation detail');
    });
    const failure = await requestJson(
      '/api/items',
      { fetch },
      unavailable,
    ).catch((error: unknown) => error);
    expect(failure).toMatchObject({
      code: 'NETWORK_OFFLINE',
      status: null,
      transport: true,
    });
  });

  it.each(operations)(
    '$name carries NETWORK_OFFLINE, null status, and transport when fetch rejects while the browser is offline',
    async (operation) => {
      vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          throw new TypeError('network implementation detail');
        }),
      );
      const failure = await operation.invoke().catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(operation.errorClass);
      expect(failure).toMatchObject({
        code: 'NETWORK_OFFLINE',
        status: null,
        transport: true,
      });
    },
  );

  it('short-circuits before fetch when the browser reports itself offline', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response('{}', { status: 200 }),
    );
    const failure = await requestJson(
      '/api/items',
      { fetch },
      () => new Error('unavailable'),
    ).catch((error: unknown) => error);
    expect(failure).toMatchObject({
      code: 'NETWORK_OFFLINE',
      status: null,
      transport: true,
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('parseJsonResponse marks an unparsable body with the real status and correlation header', async () => {
    const invalid = () =>
      Object.assign(new Error('invalid'), {
        code: 'AUTH_UNAVAILABLE',
        status: 503,
      });
    const failure = await parseJsonResponse(
      new Response('not json', {
        status: 200,
        headers: { 'x-request-id': requestId },
      }),
      z.object({ ok: z.literal(true) }),
      invalid,
    ).catch((error: unknown) => error);
    expect(failure).toMatchObject({
      code: 'MALFORMED_RESPONSE',
      status: 200,
      requestId,
    });
  });
});

describe('error-envelope normalization', () => {
  it.each(operations)(
    '$name reads requestId from the envelope before the response header',
    async (operation) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          errorResponse(operation, {
            envelopeRequestId: 'envelope-correlation',
            headerRequestId: 'header-correlation',
          }),
        ),
      );
      const failure = await operation.invoke().catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(operation.errorClass);
      expect(failure).toMatchObject({
        code: operation.validCode,
        status: operation.validStatus,
        requestId: 'envelope-correlation',
      });
    },
  );

  it.each(operations)(
    '$name falls back to the x-request-id response header',
    async (operation) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          errorResponse(operation, { headerRequestId: requestId }),
        ),
      );
      const failure = await operation.invoke().catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(operation.errorClass);
      expect(failure).toMatchObject({ requestId });
    },
  );

  it.each(operations)(
    '$name maps an unparsable error body to MALFORMED_RESPONSE with the real status',
    async (operation) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response('<html>upstream proxy failure</html>', {
              status: 502,
              headers: { 'x-request-id': requestId },
            }),
        ),
      );
      const failure = await operation.invoke().catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(operation.errorClass);
      expect(failure).toMatchObject({
        code: 'MALFORMED_RESPONSE',
        status: 502,
        requestId,
      });
    },
  );

  it('chatClientError preserves a quota refusal correlation id', async () => {
    const error = await chatClientError(
      Response.json(
        {
          error: { code: 'org_quota_exceeded', message: 'private' },
          requestId,
        },
        { status: 429 },
      ),
    );
    expect(error).toMatchObject({
      code: 'org_quota_exceeded',
      status: 429,
      requestId,
    });
  });
});
