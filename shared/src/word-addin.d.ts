import { z } from 'zod';
/**
 * F19 Word add-in versioned API contracts (spec §4.2, adjudicated STOP (a)
 * answer 1): handoff ticket issuance and exchange. The ticket response never
 * carries a bearer token; the exchange response never echoes the ticket.
 */
export declare const addinTicketIssueResponseSchema: z.ZodObject<{
    ticket: z.ZodString;
    expiresAt: z.ZodISODateTime;
    targetOrigin: z.ZodString;
}, z.core.$strict>;
export type AddinTicketIssueResponse = z.infer<typeof addinTicketIssueResponseSchema>;
export declare const addinTicketExchangeRequestSchema: z.ZodObject<{
    ticket: z.ZodString;
    state: z.ZodString;
    addinVersion: z.ZodString;
}, z.core.$strict>;
export type AddinTicketExchangeRequest = z.infer<typeof addinTicketExchangeRequestSchema>;
export declare const addinSessionSchema: z.ZodObject<{
    bearerToken: z.ZodString;
    bearerExpiresAt: z.ZodISODateTime;
    refreshToken: z.ZodString;
    userId: z.ZodUUID;
    organizationId: z.ZodUUID;
    targetOrigin: z.ZodString;
}, z.core.$strict>;
export type AddinSession = z.infer<typeof addinSessionSchema>;
/**
 * F19 task 7 versioned client enforcement (spec §4.10): inventory routes
 * reject missing, malformed, or below-minimum client versions with this
 * typed failure so the task pane renders its upgrade path. The deprecated
 * state is separately derivable from response headers without server
 * internals.
 */
export declare const addinUpgradeRequiredSchema: z.ZodObject<{
    error: z.ZodObject<{
        code: z.ZodLiteral<"addin_upgrade_required">;
        minimumVersion: z.ZodString;
    }, z.core.$strict>;
}, z.core.$strict>;
export type AddinUpgradeRequired = z.infer<typeof addinUpgradeRequiredSchema>;
export declare const ADDIN_VERSION_COMPATIBILITY_VERSION = 1;
