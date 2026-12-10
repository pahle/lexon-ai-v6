export type RunAuthorizationPhase =
  'start' | 'resume' | 'tool' | 'decision' | 'cancel';

export interface RunPolicyFacts {
  readonly phase: RunAuthorizationPhase;
  readonly actorUserId: string;
  readonly initiatingUserId: string;
  readonly emailVerified: boolean;
  readonly banned: boolean;
  readonly twoFactorEnabled: boolean;
  readonly mfaVerifiedAt: Date | null;
  readonly membershipRole: string | null;
  readonly organizationKind: string;
  readonly organizationState: string;
  readonly require2fa: boolean;
  readonly profileId: string;
  readonly capabilities: readonly string[];
  /** F6 §9 project gate inputs (null/false for standalone & zero-resource
   * runs — the arms below stay inert there). */
  readonly projectId: string | null;
  readonly ownerProjectRole: 'owner' | 'editor' | 'viewer' | null;
  readonly ownerDenied: boolean;
  /** F9 S2 memory audience inputs, mirrored from RunActorFacts. */
  readonly personalMemoryEnabled: boolean;
  readonly matterMemoryEnabled: boolean;
  readonly activeShareCount: number;
  readonly projectMemberCount: number;
}

export interface CapabilityDecision {
  readonly allowed: boolean;
  readonly mayDecide: boolean;
  readonly capabilities: readonly string[];
}

export function decideRunCapabilities(
  input: RunPolicyFacts,
): CapabilityDecision {
  const mfaValid =
    input.mfaVerifiedAt instanceof Date &&
    Number.isFinite(input.mfaVerifiedAt.getTime());
  const eligible =
    input.emailVerified &&
    !input.banned &&
    input.membershipRole !== null &&
    (input.organizationKind === 'team' ||
      input.organizationKind === 'personal') &&
    input.organizationState === 'active' &&
    (!(input.twoFactorEnabled || input.require2fa) || mfaValid);
  const actorIsInitiator = input.actorUserId === input.initiatingUserId;
  // F6 §9 project gate: a deny row walls off the whole run, a project-bound
  // chat may only run under 'project-chat' (the 'chat' profile would drop the
  // project context silently), and 'project-chat' itself requires the chat
  // owner to keep owner/editor standing. Every violation reads as
  // AI_ACCESS_REVOKED on the caller's phase.
  const projectBlocked =
    input.ownerDenied ||
    (input.projectId !== null && input.profileId === 'chat') ||
    (input.profileId === 'project-chat' &&
      (input.projectId === null ||
        (input.ownerProjectRole !== 'owner' &&
          input.ownerProjectRole !== 'editor')));
  const allowed = eligible && actorIsInitiator && !projectBlocked;
  const mayDecide = allowed && input.phase === 'decision';

  // F9 S2 audience matrix. `memory.propose` is one umbrella capability, so
  // it survives only when at least one writable scope is eligible. The
  // scope dimension itself is revalidated by the proposal hook/write path.
  // `projectId:null` is also the zero-resource shape; because the definer
  // inputs carry no positive bound-chat bit, the standalone arm is limited to
  // the interactive `chat` surface rather than treating every resource-less
  // profile as a private standalone conversation.
  const standaloneChat = input.projectId === null && input.profileId === 'chat';
  const personalWorkspaceMatter =
    input.projectId !== null &&
    input.organizationKind === 'personal' &&
    input.projectMemberCount === 1;
  const userScopeEligible =
    input.personalMemoryEnabled &&
    input.activeShareCount === 0 &&
    (standaloneChat || personalWorkspaceMatter);
  const projectScopeEligible =
    input.matterMemoryEnabled &&
    input.projectId !== null &&
    (input.ownerProjectRole === 'owner' || input.ownerProjectRole === 'editor');
  const memoryProposable = userScopeEligible || projectScopeEligible;
  const capabilities = allowed ? [...new Set(input.capabilities)] : [];

  return Object.freeze({
    allowed,
    mayDecide,
    capabilities: Object.freeze(
      memoryProposable
        ? capabilities
        : capabilities.filter((capability) => capability !== 'memory.propose'),
    ),
  });
}
