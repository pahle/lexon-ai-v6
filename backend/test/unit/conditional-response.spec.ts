import { randomUUID } from 'node:crypto';
import { describe, expect, test, vi } from 'vitest';
import {
  ifNoneMatchMatches,
  replyConditional,
} from '../../src/infrastructure/http/index.js';
import { RequestIdentity } from '../../src/modules/identity-access/request-identity.js';
import { DocumentsController } from '../../src/modules/documents/documents.controller.js';
import { LibraryDocumentsController } from '../../src/modules/documents/library-documents.controller.js';

function fakeResponse() {
  return {
    statusCode: 200,
    headers: {} as Record<string, string>,
    calls: [] as string[],
    setHeader(name: string, value: string) {
      this.headers[name] = value;
    },
    status(code: number) {
      this.calls.push(`status:${code}`);
      this.statusCode = code;
      return this;
    },
    end() {
      this.calls.push('end');
      return this;
    },
    send() {
      this.calls.push('send');
      return this;
    },
    json() {
      this.calls.push('json');
      return this;
    },
  };
}

function cookieIdentityContext(origin: string) {
  const userId = randomUUID();
  const orgId = randomUUID();
  return {
    identity: {
      userId,
      sessionId: randomUUID(),
      activeOrganizationId: orgId,
      channel: 'cookie' as const,
      platformAdmin: false,
      mfaVerifiedAt: null,
      reauthenticatedAt: null,
    },
    tenant: { orgId, userId, role: 'owner' as const },
    summary: {
      user: { id: userId, name: 'Owner', email: 'owner@example.test' },
      organization: { id: orgId, name: 'Team', slug: 'team' },
    },
    headers: new Headers({ origin }),
  };
}

async function runWithIdentity<T>(action: () => Promise<T> | T) {
  const identities = new RequestIdentity();
  const request = {};
  const context = cookieIdentityContext('https://lexon.example');
  identities.prepare(
    request,
    {
      identity: context.identity,
      tenant: context.tenant,
      summary: context.summary,
    } as Parameters<RequestIdentity['prepare']>[1],
    context.headers,
  );
  return identities.run(request, async () => action());
}

describe('ifNoneMatchMatches', () => {
  test('absent and empty headers do not match', () => {
    expect(ifNoneMatchMatches(undefined, 'W/"a"')).toBe(false);
    expect(ifNoneMatchMatches('', 'W/"a"')).toBe(false);
  });

  test('weak comparison matches weak and strong forms of the same tag', () => {
    expect(ifNoneMatchMatches('W/"a"', '"a"')).toBe(true);
    expect(ifNoneMatchMatches('"a"', 'W/"a"')).toBe(true);
  });

  test('a list matches when any member weakly matches', () => {
    expect(ifNoneMatchMatches('"x", W/"a"', 'W/"a"')).toBe(true);
  });

  test('star matches any current tag', () => {
    expect(ifNoneMatchMatches('*', 'W/"a"')).toBe(true);
  });

  test('whitespace-only members are ignored and mismatches return false', () => {
    expect(ifNoneMatchMatches('   ', 'W/"a"')).toBe(false);
    expect(ifNoneMatchMatches('"x",   , "y"', 'W/"a"')).toBe(false);
    expect(ifNoneMatchMatches('"x"', 'W/"a"')).toBe(false);
  });
});

describe('replyConditional', () => {
  test('match sets validator headers and status without ending or writing the response', () => {
    const response = fakeResponse();
    const result = replyConditional(response as never, {
      notModified: true,
      etag: 'W/"a"',
    });
    expect(result).toBeUndefined();
    expect(response.statusCode).toBe(304);
    expect(response.headers).toEqual({
      etag: 'W/"a"',
      'cache-control': 'no-store',
    });
    expect(response.calls).toEqual(['status:304']);
  });

  test('miss sets validator headers and returns the body without a status call', () => {
    const response = fakeResponse();
    const body = { items: [], pageInfo: { nextCursor: null } };
    const result = replyConditional(response as never, {
      notModified: false,
      etag: 'W/"a"',
      body,
    });
    expect(result).toBe(body);
    expect(response.statusCode).toBe(200);
    expect(response.headers).toEqual({
      etag: 'W/"a"',
      'cache-control': 'no-store',
    });
    expect(response.calls).toEqual([]);
  });
});

describe('document list controllers', () => {
  test('DocumentsController.list leaves a 304 response for the passthrough framework', async () => {
    const response = fakeResponse();
    const documents = {
      list: vi.fn(async () => ({ notModified: true, etag: 'W/"a"' })),
    };
    const controller = new DocumentsController(documents as never);
    const result = await runWithIdentity(() =>
      controller.list(
        randomUUID(),
        undefined,
        undefined,
        undefined,
        undefined,
        'W/"a"',
        response as never,
      ),
    );
    expect(result).toBeUndefined();
    expect(response.statusCode).toBe(304);
    expect(response.calls).toEqual(['status:304']);
    expect(response.calls).not.toContain('end');
  });

  test('LibraryDocumentsController.list leaves a 304 response for the passthrough framework', async () => {
    const response = fakeResponse();
    const documents = {
      listLibrary: vi.fn(async () => ({ notModified: true, etag: 'W/"a"' })),
    };
    const controller = new LibraryDocumentsController(documents as never);
    const result = await runWithIdentity(() =>
      controller.list(
        { scope: 'personal', kind: 'files' },
        {},
        'W/"a"',
        response as never,
      ),
    );
    expect(result).toBeUndefined();
    expect(response.statusCode).toBe(304);
    expect(response.calls).toEqual(['status:304']);
    expect(response.calls).not.toContain('end');
  });
});
