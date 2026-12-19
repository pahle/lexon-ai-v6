import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { ErrorAction, ErrorCategory } from '@lexon/contracts';
import {
  FEEDBACK_SURFACE,
  presentError,
  toApiFailure,
  type ErrorContext,
} from '../../src/lib/errors/present-error';

const contexts = ['page', 'list', 'inline', 'action', 'route'] as const;

type Case = {
  readonly name: string;
  readonly error: unknown;
  readonly category: ErrorCategory;
  readonly action: ErrorAction;
  readonly copy: string;
};

const cases: readonly Case[] = [
  {
    name: '400 VALIDATION_ERROR',
    error: { code: 'VALIDATION_ERROR', status: 400 },
    category: 'validation',
    action: 'correct_input',
    copy: 'highlighted fields',
  },
  {
    name: '401 AUTH_REQUIRED',
    error: { code: 'AUTH_REQUIRED', status: 401 },
    category: 'unauthenticated',
    action: 'sign_in',
    copy: 'Sign in again',
  },
  {
    name: '403 ORG_FORBIDDEN',
    error: { code: 'ORG_FORBIDDEN', status: 403 },
    category: 'forbidden',
    action: 'request_access',
    copy: 'owner or an admin',
  },
  {
    name: '404 NOT_FOUND',
    error: { code: 'NOT_FOUND', status: 404 },
    category: 'not_found',
    action: 'go_back',
    copy: 'moved or removed',
  },
  {
    name: '409 ORG_STATE_CHANGED',
    error: { code: 'ORG_STATE_CHANGED', status: 409 },
    category: 'conflict',
    action: 'refresh',
    copy: 'Refresh and try again',
  },
  {
    name: '429 org_quota_exceeded',
    error: { code: 'org_quota_exceeded', status: 429 },
    category: 'quota',
    action: 'contact_admin',
    copy: 'raise the limit',
  },
  {
    name: '503 AI_CAPACITY_EXCEEDED',
    error: { code: 'AI_CAPACITY_EXCEEDED', status: 503 },
    category: 'capacity',
    action: 'wait',
    copy: 'try again shortly',
  },
  {
    name: 'offline',
    error: { code: 'NETWORK_OFFLINE', status: null, transport: true },
    category: 'offline',
    action: 'reconnect',
    copy: 'connection',
  },
  {
    name: '503 SERVICE_UNAVAILABLE',
    error: { code: 'SERVICE_UNAVAILABLE', status: 503 },
    category: 'unavailable',
    action: 'retry',
    copy: 'temporarily unavailable',
  },
  {
    name: 'malformed success body',
    error: { code: 'MALFORMED_RESPONSE', status: 200 },
    category: 'unexpected',
    action: 'retry',
    copy: 'Try again',
  },
];

function surfaceFor(context: ErrorContext) {
  if (context === 'route') return 'route';
  if (context === 'page' || context === 'list') return 'state';
  return 'inline';
}

describe('presentError taxonomy', () => {
  it('maps the spec table to category, action, copy, and surface in every context', () => {
    for (const row of cases) {
      for (const context of contexts) {
        const presented = presentError({
          error: row.error,
          context,
          area: 'organizations',
          subject: 'Dewi Lestari',
          operation: context === 'action' ? 'save' : 'load',
        });
        expect(presented.category, `${row.name} in ${context}`).toBe(
          row.category,
        );
        expect(presented.action?.kind, `${row.name} in ${context}`).toBe(
          row.action,
        );
        expect(presented.surface, `${row.name} in ${context}`).toBe(
          surfaceFor(context),
        );
        expect(presented.title.length).toBeGreaterThan(0);
        const expectedCopy =
          context === 'action' &&
          (row.category === 'unavailable' || row.category === 'unexpected')
            ? 'changes are still here'
            : row.copy;
        expect(presented.body, `${row.name} in ${context}`).toContain(
          expectedCopy,
        );
        expect(presented.body).not.toMatch(/undefined|null|\[object Object\]/);
      }
    }
  });

  it('interpolates the feature subject into load and save copy', () => {
    const load = presentError({
      error: { code: 'SERVICE_UNAVAILABLE', status: 503 },
      context: 'list',
      area: 'documents',
      subject: 'Dewi Lestari',
      operation: 'load',
    });
    expect(load.body).toContain('Dewi Lestari');
    expect(load.body).toContain('could not load');

    const save = presentError({
      error: { code: 'SERVICE_UNAVAILABLE', status: 503 },
      context: 'action',
      area: 'organizations',
      subject: 'the organization settings',
      operation: 'save',
    });
    expect(save.body).toBe(
      'We could not save the organization settings. Your changes are still here. Try again.',
    );
  });

  it('uses the generic status fallback for status-derived generic or unknown codes', () => {
    expect(
      presentError({
        error: { code: 'REQUEST_REJECTED', status: 403 },
        context: 'inline',
        area: 'workspace',
      }).category,
    ).toBe('forbidden');
    expect(
      presentError({
        error: { code: 'INTERNAL_ERROR', status: 500 },
        context: 'inline',
        area: 'workspace',
      }).category,
    ).toBe('unexpected');
    expect(
      presentError({
        error: { code: 'not_a_registered_code', status: 409 },
        context: 'inline',
        area: 'workspace',
      }).category,
    ).toBe('conflict');
  });

  it('normalizes client-side parse, timeout, abort, and unknown failures without raw text', () => {
    const parsed = z.object({ ok: z.literal(true) }).safeParse({});
    if (parsed.success) throw new Error('fixture must fail');
    expect(toApiFailure(parsed.error)).toMatchObject({
      code: 'MALFORMED_RESPONSE',
      status: null,
    });
    expect(toApiFailure(new TypeError('fetch failed'))).toMatchObject({
      code: 'NETWORK_OFFLINE',
      status: null,
      transport: true,
    });
    expect(
      toApiFailure(Object.assign(new Error('aborted'), { name: 'AbortError' })),
    ).toMatchObject({ code: 'NETWORK_OFFLINE', status: null, transport: true });
    expect(
      toApiFailure(new Error('private implementation detail')),
    ).toMatchObject({
      code: 'INTERNAL_ERROR',
      status: null,
      transport: false,
    });
  });

  it('keeps AI and chat safe wire wording while applying the taxonomy action', () => {
    const presented = presentError({
      error: { code: 'AI_CAPACITY_EXCEEDED', status: 503 },
      context: 'inline',
      area: 'chats',
    });
    expect(presented.body).toContain(
      'The AI service is busy. Please try again shortly.',
    );
    expect(presented.action?.kind).toBe('wait');
  });

  it('never echoes hostile SQL, stacks, providers, hostnames, causes, or raw messages', () => {
    const hostile = [
      'SELECT * FROM users WHERE tenant_id',
      'at ProviderClient.parse (node_modules/openai/dist/index.js:42:17)',
      'OpenAIAnthropicGemini provider failure',
      'db-primary.internal.example.com',
      'private upstream detail',
      'caused by secret certificate chain',
    ];
    const corpus: unknown[] = [
      Object.assign(new Error(hostile[4]), {
        code: 'INTERNAL_ERROR',
        status: 500,
        stack: hostile[1],
      }),
      {
        code: 'INTERNAL_ERROR',
        status: 500,
        message: hostile[0],
        stack: hostile[1],
        cause: { message: hostile[5] },
      },
      {
        code: 'AI_INTERNAL',
        status: 503,
        message: hostile[2],
        cause: new Error(hostile[3]),
      },
    ];
    for (const error of corpus) {
      const presented = presentError({
        error,
        context: 'action',
        area: 'documents',
        subject: 'documents',
        operation: 'save',
      });
      const output = [
        presented.title,
        presented.body,
        presented.action?.label ?? '',
        presented.action?.href ?? '',
      ].join('\n');
      for (const text of hostile) expect(output).not.toContain(text);
    }
  });

  it('fixes the central feedback surface rule', () => {
    expect(FEEDBACK_SURFACE).toEqual({
      mutationSuccess: 'toast',
      blockingFailure: 'inline',
      loadFailure: 'state',
      destructiveConfirm: 'alert-dialog',
    });
  });
});
