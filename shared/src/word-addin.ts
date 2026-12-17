import { z } from 'zod';

/**
 * F19 Word add-in versioned API contracts (spec §4.2, adjudicated STOP (a)
 * answer 1): handoff ticket issuance and exchange. The ticket response never
 * carries a bearer token; the exchange response never echoes the ticket.
 */
export const addinTicketIssueResponseSchema = z.strictObject({
  ticket: z.string().min(43).max(86),
  expiresAt: z.iso.datetime(),
});
export type AddinTicketIssueResponse = z.infer<
  typeof addinTicketIssueResponseSchema
>;

export const addinTicketExchangeRequestSchema = z.strictObject({
  ticket: z.string().min(43).max(86),
  state: z.string().min(43).max(86),
  addinVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
});
export type AddinTicketExchangeRequest = z.infer<
  typeof addinTicketExchangeRequestSchema
>;

export const addinSessionSchema = z.strictObject({
  bearerToken: z.string().min(1),
  bearerExpiresAt: z.iso.datetime(),
  refreshToken: z.string().min(1),
  userId: z.uuid(),
  organizationId: z.uuid(),
  targetOrigin: z.string().startsWith('https://'),
});
export type AddinSession = z.infer<typeof addinSessionSchema>;
