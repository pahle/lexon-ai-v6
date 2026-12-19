import { afterEach, describe, expect, it, vi } from 'vitest';
import { presentError } from '../../src/lib/errors/present-error';
import {
  configureUnexpectedErrorReporter,
  createBrowserSentryClient,
  resetUnexpectedErrorReporting,
} from '../../src/lib/sentry-client';
import { supportDestination } from '../../src/lib/support-config';

const requestId = '3f9a2c1b-full-correlation-id';
const unexpected = {
  code: 'INTERNAL_ERROR',
  status: 500,
  requestId,
  transport: false,
};

afterEach(() => {
  vi.unstubAllEnvs();
  resetUnexpectedErrorReporting();
});

describe('support destination configuration', () => {
  it('accepts only mailto and https destinations and never adds subject text', () => {
    expect(supportDestination('https://support.example.test/help')).toEqual({
      href: 'https://support.example.test/help',
      label: 'Contact support',
    });
    expect(supportDestination('mailto:support@example.test')).toEqual({
      href: 'mailto:support@example.test',
      label: 'Contact support',
    });
    for (const value of [
      undefined,
      '',
      'http://support.example.test',
      'javascript:alert(1)',
      'https://support.example.test/help?subject=Private%20document',
    ])
      expect(supportDestination(value)).toEqual({
        label: 'Contact your workspace administrator',
      });
  });
});

describe('support escalation', () => {
  it('appears for an unexpected action failure with a short reference and full copy id', () => {
    vi.stubEnv('NEXT_PUBLIC_LEXON_SUPPORT_URL', 'https://support.example.test');
    const presented = presentError({
      error: unexpected,
      context: 'action',
      area: 'documents',
      operation: 'save',
      attempt: 1,
    });
    expect(presented.reference).toBe('3F9A2C1B');
    expect(presented.support).toMatchObject({
      label: 'Contact support',
      reference: '3F9A2C1B',
      copyValue: requestId,
      href: 'https://support.example.test',
      area: 'documents',
    });
    expect(presented.support?.href).not.toContain('subject=');
  });

  it('withheld until a second consecutive unavailable or unexpected failure of the same operation', () => {
    const unavailable = {
      code: 'SERVICE_UNAVAILABLE',
      status: 503,
      requestId,
      transport: false,
    };
    for (const error of [unavailable, unexpected]) {
      expect(
        presentError({
          error,
          context: 'inline',
          area: 'documents',
          operation: 'load',
          attempt: 1,
        }).support,
      ).toBeUndefined();
      expect(
        presentError({
          error,
          context: 'inline',
          area: 'documents',
          operation: 'load',
          attempt: 2,
        }).support?.reference,
      ).toBe('3F9A2C1B');
    }
  });

  it('does not appear for non-escalating categories and uses administrator copy without a valid link', () => {
    vi.stubEnv('NEXT_PUBLIC_LEXON_SUPPORT_URL', 'javascript:alert(1)');
    expect(
      presentError({
        error: { code: 'ORG_FORBIDDEN', status: 403, requestId },
        context: 'action',
        area: 'organizations',
        operation: 'save',
        attempt: 3,
      }).support,
    ).toBeUndefined();
    const support = presentError({
      error: unexpected,
      context: 'action',
      area: 'documents',
      operation: 'save',
    }).support;
    expect(support).toMatchObject({
      label: 'Contact your workspace administrator',
    });
    expect(support?.href).toBeUndefined();
  });
});

describe('unexpected error reporting', () => {
  it('reports only unexpected failures once per fingerprint with the scrubbed payload', () => {
    const sent: Array<{ error: unknown; context?: unknown }> = [];
    configureUnexpectedErrorReporter({
      enabled: true,
      captureError(error, context) {
        sent.push({ error, context });
      },
    });
    const input = {
      error: Object.assign(new Error('private upstream detail'), unexpected),
      context: 'action' as const,
      area: 'documents' as const,
      operation: 'save',
    };
    presentError(input);
    presentError(input);
    presentError({ ...input, operation: 'delete' });
    presentError({
      ...input,
      error: { code: 'SERVICE_UNAVAILABLE', status: 503, requestId },
    });
    expect(sent).toHaveLength(2);
    const serialized = JSON.stringify(sent[0]?.context);
    expect(serialized).not.toContain('private upstream detail');
    expect(serialized).toContain('INTERNAL_ERROR');
    expect(serialized).toContain('documents');
    expect(serialized).toContain('save');
    expect(serialized).toContain(requestId);
    expect(sent[0]?.context).toMatchObject({
      fingerprint: ['INTERNAL_ERROR', 'documents', 'save'],
    });
  });

  it('sends the fingerprint and scrubbed correlation payload through the real tunnel client', async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValue(new Response('{}', { status: 202 }));
    vi.stubGlobal('fetch', fetchSpy);
    configureUnexpectedErrorReporter(
      createBrowserSentryClient({
        dsn: 'https://abcdef0123456789abcdef0123456789@sentry.example.test/42',
      }),
    );
    presentError({
      error: Object.assign(new Error('private upstream detail'), unexpected),
      context: 'action',
      area: 'documents',
      operation: 'save',
    });
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const body = String(init.body);
    expect(init.credentials).toBe('omit');
    expect(body).toContain('client_unexpected_failure');
    expect(body).toContain('INTERNAL_ERROR');
    expect(body).toContain('documents');
    expect(body).toContain('save');
    expect(body).toContain(requestId);
    expect(body).toContain('fingerprint');
    expect(body).not.toContain('private upstream detail');
  });

  it('never lets telemetry capture failure escape error presentation', () => {
    configureUnexpectedErrorReporter({
      enabled: true,
      captureError() {
        throw new Error('telemetry implementation failure');
      },
    });
    expect(() =>
      presentError({
        error: unexpected,
        context: 'action',
        area: 'documents',
        operation: 'save',
      }),
    ).not.toThrow();
  });

  it('reset restores the default reporter as well as clearing dedupe state', () => {
    const sent: unknown[] = [];
    configureUnexpectedErrorReporter({
      enabled: true,
      captureError(error) {
        sent.push(error);
      },
    });
    resetUnexpectedErrorReporting();
    presentError({
      error: unexpected,
      context: 'action',
      area: 'documents',
      operation: 'save',
    });
    expect(sent).toEqual([]);
  });
});
