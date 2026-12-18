import { z } from 'zod';

export interface TenantContext {
  readonly orgId: string;
  readonly userId?: string;
}
export interface OwnedChatAuthorizationScope {
  readonly scope: 'owned-chat';
  readonly orgId: string;
  readonly userId: string;
  readonly excludeDeleted: true;
}
export interface ChatReadAuthorizationScope {
  readonly scope: 'chat-read';
  readonly orgId: string;
  readonly userId: string;
  readonly excludeDeleted: true;
}
export interface SharedChatAuthorizationScope {
  readonly scope: 'shared-chat';
  readonly orgId: string;
  readonly userId: string;
  readonly excludeDeleted: true;
}
export interface DocumentRetrievalAuthorizationScope {
  readonly scope: 'document-retrieval';
  readonly orgId: string;
  readonly userId: string;
  readonly excludeDeleted: true;
}
export type ChatAuthorizationScope =
  | OwnedChatAuthorizationScope
  | ChatReadAuthorizationScope
  | SharedChatAuthorizationScope;
export type AuthorizationScope =
  ChatAuthorizationScope | DocumentRetrievalAuthorizationScope;
export interface AuthorizationPredicate {
  readonly orgId: string;
  readonly userId: string;
  readonly excludeDeleted: true;
  /** Emits the scope's SQL fragment against the given table alias with
   * caller-supplied parameter placeholders so it composes into queries whose
   * parameter order differs. Every fragment comes from the central access
   * definers/audience tables for its resource family — no repository
   * hand-rolls project, share, or library EXISTS clauses (F6 §4.1/F8 S6). */
  readonly where: (
    alias: string,
    orgParam: string,
    userParam: string,
  ) => string;
}
export type ChatAuthorizationPredicate = AuthorizationPredicate;
const contextSchema = z.object({
  orgId: z.uuid(),
  userId: z.uuid().optional(),
});
const authorizationScopeSchema = z
  .object({
    scope: z.enum([
      'owned-chat',
      'chat-read',
      'shared-chat',
      'document-retrieval',
    ]),
    orgId: z.uuid(),
    userId: z.uuid(),
    excludeDeleted: z.literal(true),
  })
  .strict();

// F6 §4.1 fragments. The alias is a fixed table alias supplied by the caller
// (never user input); the parameters are positional placeholders the caller
// binds to validated UUIDs. `ops.lexon_project_access` is claim-bound and
// checks the deny table before every role arm — deny wins on every fragment.
function ownedChatWhere(
  alias: string,
  orgParam: string,
  userParam: string,
): string {
  return (
    `${alias}.org_id=${orgParam} AND ${alias}.owner_user_id=${userParam} ` +
    `AND ${alias}.deleted_at IS NULL ` +
    `AND (${alias}.project_id IS NULL OR ` +
    `ops.lexon_project_access(${alias}.org_id,${alias}.project_id,${userParam})<>'none')`
  );
}

function chatReadWhere(
  alias: string,
  orgParam: string,
  userParam: string,
): string {
  return (
    `${alias}.org_id=${orgParam} AND ${alias}.deleted_at IS NULL ` +
    `AND ops.lexon_org_member(${alias}.org_id,${userParam}) ` +
    `AND ((${alias}.project_id IS NULL AND (${alias}.owner_user_id=${userParam} ` +
    `OR EXISTS (SELECT 1 FROM app.chat_shares s ` +
    `WHERE s.org_id=${alias}.org_id AND s.chat_id=${alias}.id ` +
    `AND s.user_id=${userParam}))) ` +
    `OR (${alias}.project_id IS NOT NULL ` +
    `AND ops.lexon_project_access(${alias}.org_id,${alias}.project_id,${userParam})<>'none') ` +
    `OR EXISTS (SELECT 1 FROM app.tabular_review_chats review_chat ` +
    `WHERE review_chat.org_id=${alias}.org_id AND review_chat.chat_id=${alias}.id ` +
    `AND ops.lexon_tabular_review_access(review_chat.org_id,review_chat.review_id,${userParam})<>'none'))`
  );
}

function sharedChatWhere(
  alias: string,
  orgParam: string,
  userParam: string,
): string {
  return (
    `${alias}.org_id=${orgParam} AND ${alias}.deleted_at IS NULL ` +
    `AND ${alias}.project_id IS NULL AND ${alias}.owner_user_id<>${userParam} ` +
    `AND EXISTS (SELECT 1 FROM app.chat_shares s ` +
    `WHERE s.org_id=${alias}.org_id AND s.chat_id=${alias}.id ` +
    `AND s.user_id=${userParam})`
  );
}

/** F8 S6 against an app.documents alias. The library arms are the exact
 * SELECT-time expansion of migration 0074's `ops.lexon_library_access`:
 * valid library kind, transaction user claim bound to the predicate user,
 * current org membership, then personal-owner or firm-container. The claim
 * binding is security-critical — an org-only worker lane must not activate
 * the firm-library arm merely because a user id was bound as a parameter. */
function documentRetrievalWhere(
  alias: string,
  orgParam: string,
  userParam: string,
): string {
  return (
    `${alias}.org_id=${orgParam} AND ${alias}.deleted_at IS NULL AND (` +
    `(${alias}.project_id IS NOT NULL AND ` +
    `ops.lexon_project_access(${alias}.org_id,${alias}.project_id,${userParam})<>'none') OR ` +
    `(${alias}.library_kind IN ('files','templates') ` +
    `AND NULLIF(current_setting('app.user_id',true),'')::uuid=${userParam} ` +
    `AND ops.lexon_org_member(${alias}.org_id,${userParam}) AND ` +
    `((${alias}.library_scope='personal' AND ${alias}.library_owner_user_id=${userParam}) OR ` +
    `(${alias}.library_scope='firm' AND ${alias}.library_owner_user_id IS NULL))))`
  );
}

const AUTHORIZATION_SCOPE_WHERE: Record<
  AuthorizationScope['scope'],
  (alias: string, orgParam: string, userParam: string) => string
> = {
  'owned-chat': ownedChatWhere,
  'chat-read': chatReadWhere,
  'shared-chat': sharedChatWhere,
  'document-retrieval': documentRetrievalWhere,
};

export function validateTenantContext(ctx: TenantContext): TenantContext {
  const result = contextSchema.safeParse(ctx);
  if (!result.success)
    throw new Error(
      `Invalid tenant context: ${result.error.issues.map((issue) => issue.path.join('.')).join(', ')}`,
    );
  return Object.freeze({
    orgId: result.data.orgId,
    ...(result.data.userId === undefined ? {} : { userId: result.data.userId }),
  });
}

export function buildAuthorizationPredicate(
  ctx: TenantContext,
): Readonly<{ orgId: string }>;
export function buildAuthorizationPredicate(
  scope: AuthorizationScope,
): Readonly<AuthorizationPredicate>;
export function buildAuthorizationPredicate(
  ctx: TenantContext | AuthorizationScope,
): Readonly<{ orgId: string } | AuthorizationPredicate> {
  if (!ctx || typeof ctx !== 'object')
    throw new Error('Invalid tenant context');
  if ('scope' in ctx) {
    const parsed = authorizationScopeSchema.safeParse(ctx);
    if (!parsed.success)
      throw new Error(
        `Invalid authorization scope: ${parsed.error.issues.map((issue) => issue.path.join('.')).join(', ')}`,
      );
    const where = AUTHORIZATION_SCOPE_WHERE[parsed.data.scope];
    return Object.freeze({
      orgId: parsed.data.orgId,
      userId: parsed.data.userId,
      excludeDeleted: parsed.data.excludeDeleted,
      where,
    });
  }
  return Object.freeze({ orgId: validateTenantContext(ctx).orgId });
}
