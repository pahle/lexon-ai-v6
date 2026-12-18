import { describe, expect, it } from 'vitest';
import {
  addinTicketIssueResponseSchema,
  addinTicketExchangeRequestSchema,
  addinSessionSchema,
} from '../src/word-addin.js';

describe('F19 word add-in contracts', () => {
  it('ticket issuance response carries a ticket and expiry, never a bearer', () => {
    const parsed = addinTicketIssueResponseSchema.parse({
      ticket: 'a'.repeat(43),
      expiresAt: new Date().toISOString(),
      targetOrigin: 'https://addin.lexon.example',
    });
    expect('bearerToken' in parsed).toBe(false);
    expect(
      addinTicketIssueResponseSchema.safeParse({
        ticket: 'a'.repeat(43),
        expiresAt: new Date().toISOString(),
        targetOrigin: 'https://addin.lexon.example',
        bearerToken: 'x',
      }).success,
    ).toBe(false);
  });

  it('exchange request requires ticket, state, and semver add-in version', () => {
    expect(
      addinTicketExchangeRequestSchema.safeParse({
        ticket: 'a'.repeat(43),
        state: 'b'.repeat(43),
        addinVersion: '0.1.0',
      }).success,
    ).toBe(true);
    expect(
      addinTicketExchangeRequestSchema.safeParse({
        ticket: 'a'.repeat(43),
        state: 'b'.repeat(43),
        addinVersion: 'latest',
      }).success,
    ).toBe(false);
  });

  it('session carries exact https target origin and expiry', () => {
    const base = {
      bearerToken: 'x',
      bearerExpiresAt: new Date().toISOString(),
      refreshToken: 'y',
      userId: crypto.randomUUID(),
      organizationId: crypto.randomUUID(),
      targetOrigin: 'https://addin.lexon.example',
      capabilities: {
        surfaces: { wordChat: true, insertion: true },
        minimumAddinVersion: '0.1.0',
        currentAddinVersion: '0.1.0',
      },
    };
    expect(addinSessionSchema.safeParse(base).success).toBe(true);
    // Capability metadata is mandatory — its absence fails closed.
    const withoutCapabilities = { ...base } as Record<string, unknown>;
    delete withoutCapabilities.capabilities;
    expect(addinSessionSchema.safeParse(withoutCapabilities).success).toBe(
      false,
    );
    expect(
      addinSessionSchema.safeParse({ ...base, targetOrigin: 'http://x' })
        .success,
    ).toBe(false);
  });
});
