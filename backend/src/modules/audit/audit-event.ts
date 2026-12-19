import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { normalizeEmail, UuidSchema } from '@lexon/contracts';

const keyId = z.string().regex(/^[a-z0-9_-]{1,32}$/);
const correlation = { subjectHmac: z.string().regex(/^[a-f0-9]{64}$/), keyId };
const reason = z.enum([
  'invalid_credentials',
  'disabled',
  'invalid_factor',
  'rate_limited',
]);
const base = {
  version: z.literal(1),
  eventId: UuidSchema,
  occurredAt: z.iso.datetime(),
  actorUserId: UuidSchema.optional(),
  subjectUserId: UuidSchema.optional(),
  sessionId: UuidSchema.optional(),
  orgId: UuidSchema.optional(),
  invitationId: UuidSchema.optional(),
  memberId: UuidSchema.optional(),
  requestId: UuidSchema.optional(),
};
const failed = z
  .strictObject({
    ...base,
    type: z.literal('identity.sign_in_failed.v1'),
    outcome: z.literal('failure'),
    metadata: z.union([
      z.strictObject({ reason }),
      z.strictObject({ ...correlation, reason }),
    ]),
  })
  .refine(
    (event) =>
      event.subjectUserId
        ? !('subjectHmac' in event.metadata)
        : 'subjectHmac' in event.metadata,
    { message: 'Audit subject is required and unambiguous' },
  );
const success = z.strictObject({
  ...base,
  type: z.literal('identity.sign_in_succeeded.v1'),
  outcome: z.literal('success'),
  subjectUserId: UuidSchema,
  metadata: z.strictObject({ channel: z.enum(['cookie', 'bearer']) }),
});
// F13: one event type covers every tabular review mutation. The strict
// metadata schema is the K1 boundary by construction: ids, action, and
// numeric counts only — values, labels, questions, citations, and export
// bytes cannot be represented, so no payload scan can ever find them.
const tabularReviewAction = z.strictObject({
  ...base,
  type: z.literal('tabular.review_action.v1'),
  outcome: z.literal('success'),
  orgId: UuidSchema,
  actorUserId: UuidSchema,
  metadata: z.strictObject({
    action: z.enum([
      'create',
      'delete',
      'share',
      'run_start',
      'run_cancel',
      'manual_edit',
      'export_request',
      'export_download',
    ]),
    reviewId: UuidSchema,
    runId: UuidSchema.optional(),
    exportId: UuidSchema.optional(),
    targetCellCount: z.number().int().nonnegative().optional(),
    columnCount: z.number().int().nonnegative().optional(),
    rowCount: z.number().int().nonnegative().optional(),
  }),
});
const organization = z.strictObject({
  ...base,
  type: z.literal('organization.created.v1'),
  outcome: z.literal('success'),
  orgId: UuidSchema,
  actorUserId: UuidSchema,
  metadata: z.strictObject({
    kind: z.enum(['personal', 'team']),
    source: z.enum(['user', 'platform']),
  }),
});
const setup = z
  .strictObject({
    ...base,
    type: z.literal('platform.admin_setup_invoked.v1'),
    outcome: z.enum(['success', 'refused']),
    metadata: z.union([
      z.strictObject({
        additional: z.boolean(),
        status: z.enum(['created', 'pending', 'refused']),
      }),
      z.strictObject({
        ...correlation,
        additional: z.boolean(),
        status: z.enum(['created', 'pending', 'refused']),
      }),
    ]),
  })
  .refine(
    (event) =>
      (event.subjectUserId
        ? !('subjectHmac' in event.metadata)
        : 'subjectHmac' in event.metadata) &&
      (event.metadata.status === 'refused'
        ? event.outcome === 'refused'
        : event.outcome === 'success'),
    { message: 'Invalid administrator setup outcome or subject' },
  );
const account = z.strictObject({
  ...base,
  type: z.literal('identity.account_changed.v1'),
  outcome: z.literal('success'),
  subjectUserId: UuidSchema,
  metadata: z.strictObject({
    action: z.enum([
      'password_changed',
      'password_reset',
      'email_change_requested',
      'email_changed',
      'sessions_revoked',
      'signed_out',
    ]),
  }),
});
const security = z.strictObject({
  ...base,
  type: z.literal('identity.security_changed.v1'),
  outcome: z.literal('success'),
  subjectUserId: UuidSchema,
  actorUserId: UuidSchema,
  sessionId: UuidSchema,
  metadata: z.strictObject({
    action: z.enum([
      'enrollment_started',
      'disabled',
      'recovery_regenerated',
      'mfa_verified',
      'reauthenticated',
    ]),
  }),
});
const settings = z.strictObject({
  ...base,
  type: z.literal('organization.settings_changed.v1'),
  outcome: z.literal('success'),
  orgId: UuidSchema,
  actorUserId: UuidSchema,
  metadata: z.strictObject({
    fields: z
      .array(z.enum(['name', 'slug', 'require2fa']))
      .min(1)
      .max(3)
      .refine((fields) => new Set(fields).size === fields.length),
  }),
});
const invitation = z.strictObject({
  ...base,
  type: z.literal('organization.invitation_changed.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  orgId: UuidSchema,
  invitationId: UuidSchema,
  metadata: z.strictObject({
    action: z.enum([
      'created',
      'resent',
      'cancelled',
      'declined',
      'accepted',
      'expired_replaced',
    ]),
  }),
});
const memberAudit = {
  ...base,
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  subjectUserId: UuidSchema,
  orgId: UuidSchema,
  memberId: UuidSchema,
};
const departure = z.strictObject({
  ...memberAudit,
  type: z.literal('organization.member_departed.v1'),
  metadata: z.strictObject({ reason: z.enum(['leave', 'remove']) }),
});
const roleChange = z.strictObject({
  ...memberAudit,
  type: z.literal('organization.member_role_changed.v1'),
  metadata: z.strictObject({
    previousRole: z.enum(['member', 'admin', 'owner']),
    role: z.enum(['member', 'admin', 'owner']),
  }),
});
const sessionChange = z.strictObject({
  ...base,
  type: z.literal('identity.session_changed.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  subjectUserId: UuidSchema,
  sessionId: UuidSchema,
  metadata: z.strictObject({ action: z.enum(['bearer_issued', 'revoked']) }),
});
const provisioning = z.strictObject({
  ...base,
  type: z.literal('platform.provisioning_changed.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  orgId: UuidSchema,
  invitationId: UuidSchema,
  metadata: z.strictObject({
    action: z.enum(['created', 'resent', 'owner_replaced', 'cancelled']),
  }),
});
const disabledUser = z.strictObject({
  ...base,
  type: z.literal('platform.user_disabled_changed.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  subjectUserId: UuidSchema,
  metadata: z.strictObject({ disabled: z.boolean() }),
});
const sessionsRevoked = z.strictObject({
  ...base,
  type: z.literal('platform.user_sessions_revoked.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  subjectUserId: UuidSchema,
  metadata: z.strictObject({}),
});
const verificationResent = z.strictObject({
  ...base,
  type: z.literal('platform.verification_email_resent.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  subjectUserId: UuidSchema,
  metadata: z.strictObject({}),
});
const invitationAudit = <T extends string>(type: T) =>
  z.strictObject({
    ...base,
    type: z.literal(type),
    outcome: z.literal('success'),
    actorUserId: UuidSchema,
    invitationId: UuidSchema,
    metadata: z.strictObject({}),
  });
const accountInvitationCreated = invitationAudit(
  'platform.account_invitation_created.v1',
);
const accountInvitationResent = invitationAudit(
  'platform.account_invitation_resent.v1',
);
const accountInvitationCancelled = invitationAudit(
  'platform.account_invitation_cancelled.v1',
);
const accountInvitationAccepted = z.strictObject({
  ...base,
  type: z.literal('platform.account_invitation_accepted.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  subjectUserId: UuidSchema,
  metadata: z.strictObject({ invitationId: UuidSchema }),
});
const organizationMembersViewed = z.strictObject({
  ...base,
  type: z.literal('platform.organization_members_viewed.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  orgId: UuidSchema,
  metadata: z.strictObject({ page: z.number().int().positive() }),
});
const adminActivated = z.strictObject({
  ...base,
  type: z.literal('platform.admin_activated.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  subjectUserId: UuidSchema,
  sessionId: UuidSchema,
  metadata: z.strictObject({ additional: z.boolean() }),
});
const aiRoute = {
  runId: UuidSchema,
  model: z.string().regex(/^[a-zA-Z0-9._/-]{1,160}$/),
  provider: z.string().regex(/^[a-zA-Z0-9._/-]{1,80}$/),
};
const aiRunStarted = z.strictObject({
  ...base,
  type: z.literal('chat.run_started.v1'),
  outcome: z.literal('success'),
  orgId: UuidSchema,
  actorUserId: UuidSchema,
  metadata: z.strictObject({ ...aiRoute, status: z.literal('started') }),
});
const aiRunFinished = z
  .strictObject({
    ...base,
    type: z.literal('chat.run_finished.v1'),
    outcome: z.enum(['success', 'failure']),
    orgId: UuidSchema,
    actorUserId: UuidSchema,
    metadata: z.strictObject({
      ...aiRoute,
      status: z.enum(['completed', 'failed', 'cancelled']),
      safeCode: z
        .enum([
          'AI_BUDGET_EXCEEDED',
          'AI_ATTEMPT_LIMIT',
          'AI_ITERATION_LIMIT',
          'AI_ACCESS_REVOKED',
          'AI_MODEL_FORBIDDEN',
          'AI_PROVIDER_UNAVAILABLE',
          'AI_PROVIDER_AUTH',
          'AI_INVALID_TOOL',
          'AI_TOOL_TIMEOUT',
          'AI_TOOL_OUTCOME_UNKNOWN',
          'AI_CAPACITY_EXCEEDED',
          'AI_OUTPUT_LIMIT',
          'AI_MODEL_TIMEOUT',
          'AI_INTERNAL',
        ])
        .optional(),
    }),
  })
  .refine(
    (event) =>
      (event.metadata.status === 'completed') === (event.outcome === 'success'),
    { message: 'AI run audit status and outcome must agree' },
  );
const aiToolOperation = z
  .strictObject({
    ...base,
    type: z.literal('chat.tool_operation.v1'),
    outcome: z.enum(['success', 'failure']),
    orgId: UuidSchema,
    actorUserId: UuidSchema,
    metadata: z.strictObject({
      runId: UuidSchema,
      stepId: UuidSchema,
      operationId: UuidSchema,
      model: aiRoute.model,
      provider: aiRoute.provider,
      status: z.enum([
        'proposed',
        'pending',
        'completed',
        'failed',
        'unknown',
        'answered',
        'dismissed',
        'expired',
      ]),
    }),
  })
  .refine(
    (event) =>
      ['proposed', 'pending', 'completed', 'answered', 'dismissed'].includes(
        event.metadata.status,
      ) ===
      (event.outcome === 'success'),
    { message: 'AI tool audit status and outcome must agree' },
  );
const subagentAuditIds = {
  parentRunId: UuidSchema,
  delegationId: UuidSchema,
};
const subagentDelegationStarted = z.strictObject({
  ...base,
  type: z.literal('subagent.delegation_started.v1'),
  outcome: z.literal('success'),
  orgId: UuidSchema,
  actorUserId: UuidSchema,
  metadata: z.strictObject({
    ...subagentAuditIds,
    childRunId: UuidSchema,
    effort: z.enum(['quick', 'standard', 'deep']),
    depth: z.literal(1),
    model: aiRoute.model,
    scoped: z.boolean(),
    documentCount: z.number().int().min(0).max(32),
  }),
});
const subagentDelegationFinished = z
  .strictObject({
    ...base,
    type: z.literal('subagent.delegation_finished.v1'),
    outcome: z.enum(['success', 'failure']),
    orgId: UuidSchema,
    actorUserId: UuidSchema,
    metadata: z.strictObject({
      ...subagentAuditIds,
      childRunId: UuidSchema,
      outcome: z.enum(['completed', 'incomplete', 'failed', 'cancelled']),
      stepCount: z.number().int().min(0).max(10_000),
      durationMs: z.number().int().min(0).max(86_400_000),
      errorCode: z
        .string()
        .regex(/^[A-Z][A-Z0-9_]{1,80}$/)
        .optional(),
    }),
  })
  .refine(
    (event) =>
      ['completed', 'incomplete'].includes(event.metadata.outcome) ===
      (event.outcome === 'success'),
    { message: 'Subagent audit outcome must agree' },
  );
const subagentDelegationRefused = z.strictObject({
  ...base,
  type: z.literal('subagent.delegation_refused.v1'),
  outcome: z.literal('refused'),
  orgId: UuidSchema,
  actorUserId: UuidSchema,
  metadata: z.strictObject({
    ...subagentAuditIds,
    operationId: UuidSchema,
    reason: z.enum(['limit', 'quota', 'scope', 'capability', 'invalid']),
  }),
});
// Owner decisions carry an actor and a success outcome; the expiry sweep
// emits actor-less failure events. Both layers enforce the agreement.
const decisionAuditAgree = (event: {
  outcome: 'success' | 'failure';
  actorUserId?: string | undefined;
  metadata: { status: string };
}) =>
  event.metadata.status === 'expired'
    ? event.outcome === 'failure' && event.actorUserId === undefined
    : event.outcome === 'success' && event.actorUserId !== undefined;
const decisionAuditRefine = {
  message: 'AI decision audit status, outcome and actor must agree',
};
const aiApprovalDecided = z
  .strictObject({
    ...base,
    type: z.literal('chat.approval_decided.v1'),
    outcome: z.enum(['success', 'failure']),
    orgId: UuidSchema,
    actorUserId: UuidSchema.optional(),
    metadata: z.strictObject({
      runId: UuidSchema,
      operationId: UuidSchema,
      status: z.enum(['approved', 'rejected', 'expired']),
      reason: z.literal('superseded_by_message').optional(),
    }),
  })
  .refine(decisionAuditAgree, decisionAuditRefine);
const aiQuestionDecided = z
  .strictObject({
    ...base,
    type: z.literal('chat.question_decided.v1'),
    outcome: z.enum(['success', 'failure']),
    orgId: UuidSchema,
    actorUserId: UuidSchema.optional(),
    metadata: z.strictObject({
      runId: UuidSchema,
      operationId: UuidSchema,
      status: z.enum(['answered', 'dismissed', 'expired']),
      reason: z.literal('superseded_by_message').optional(),
    }),
  })
  .refine(decisionAuditAgree, decisionAuditRefine);
const chatCreated = z.strictObject({
  ...base,
  type: z.literal('chat.created.v1'),
  outcome: z.literal('success'),
  orgId: UuidSchema,
  actorUserId: UuidSchema,
  metadata: z.strictObject({ chatId: UuidSchema }),
});
const chatMessageSent = z.strictObject({
  ...base,
  type: z.literal('chat.message_sent.v1'),
  outcome: z.literal('success'),
  orgId: UuidSchema,
  actorUserId: UuidSchema,
  metadata: z.strictObject({ chatId: UuidSchema, messageId: UuidSchema }),
});
const chatRenamed = z.strictObject({
  ...base,
  type: z.literal('chat.renamed.v1'),
  outcome: z.literal('success'),
  orgId: UuidSchema,
  actorUserId: UuidSchema,
  metadata: z.strictObject({ chatId: UuidSchema }),
});
const chatMessageEdited = z.strictObject({
  ...base,
  type: z.literal('chat.message_edited.v1'),
  outcome: z.literal('success'),
  orgId: UuidSchema,
  actorUserId: UuidSchema,
  metadata: z.strictObject({ chatId: UuidSchema, messageId: UuidSchema }),
});
const chatMessageRegenerated = z.strictObject({
  ...base,
  type: z.literal('chat.message_regenerated.v1'),
  outcome: z.literal('success'),
  orgId: UuidSchema,
  actorUserId: UuidSchema,
  metadata: z.strictObject({ chatId: UuidSchema, messageId: UuidSchema }),
});
const chatDeletion = z.strictObject({
  ...base,
  type: z.enum(['chat.deletion_requested.v1', 'chat.deletion_completed.v1']),
  outcome: z.literal('success'),
  orgId: UuidSchema,
  actorUserId: UuidSchema,
  metadata: z.strictObject({ chatId: UuidSchema }),
});
const chatMessageFeedback = z.strictObject({
  ...base,
  type: z.literal('chat.message_feedback.v1'),
  outcome: z.literal('success'),
  orgId: UuidSchema,
  actorUserId: UuidSchema,
  metadata: z.strictObject({
    chatId: UuidSchema,
    messageId: UuidSchema,
    runId: UuidSchema,
    action: z.enum(['set', 'changed', 'cleared']),
  }),
});
// F6 — single-owner project events carry ids only; content stays in the
// tables (spec §3.8: no names, no instruction text in audit metadata).
const projectAudit = {
  ...base,
  outcome: z.literal('success'),
  orgId: UuidSchema,
  actorUserId: UuidSchema,
};
const projectCreated = z.strictObject({
  ...projectAudit,
  type: z.literal('project.created.v1'),
  metadata: z.strictObject({ projectId: UuidSchema }),
});
const projectSettings = z.strictObject({
  ...projectAudit,
  type: z.literal('project.settings_changed.v1'),
  metadata: z.strictObject({
    projectId: UuidSchema,
    fields: z
      .array(z.enum(['name', 'matterNumber', 'practiceArea']))
      .min(1)
      .max(3)
      .refine((fields) => new Set(fields).size === fields.length),
  }),
});
const projectInstructions = z.strictObject({
  ...projectAudit,
  type: z.literal('project.instructions_changed.v1'),
  metadata: z.strictObject({
    projectId: UuidSchema,
    action: z.enum(['set', 'cleared']),
  }),
});
const projectMemberAdded = z.strictObject({
  ...projectAudit,
  type: z.literal('project.member_added.v1'),
  subjectUserId: UuidSchema,
  memberId: UuidSchema,
  metadata: z.strictObject({
    projectId: UuidSchema,
    role: z.enum(['viewer', 'editor']),
  }),
});
const projectMemberRole = z.strictObject({
  ...projectAudit,
  type: z.literal('project.member_role_changed.v1'),
  subjectUserId: UuidSchema,
  memberId: UuidSchema,
  metadata: z.strictObject({
    projectId: UuidSchema,
    previousRole: z.enum(['viewer', 'editor']),
    role: z.enum(['viewer', 'editor']),
  }),
});
const projectMemberRemoved = z.strictObject({
  ...projectAudit,
  type: z.literal('project.member_removed.v1'),
  subjectUserId: UuidSchema,
  memberId: UuidSchema,
  metadata: z.strictObject({
    projectId: UuidSchema,
    reason: z.literal('deny').optional(),
  }),
});
const projectDenyAdded = z.strictObject({
  ...projectAudit,
  type: z.literal('project.deny_added.v1'),
  subjectUserId: UuidSchema,
  metadata: z.strictObject({
    projectId: UuidSchema,
    setByUserId: UuidSchema,
  }),
});
const projectDenyLifted = z.strictObject({
  ...projectAudit,
  type: z.literal('project.deny_lifted.v1'),
  subjectUserId: UuidSchema,
  metadata: z.strictObject({
    projectId: UuidSchema,
    setByUserId: UuidSchema,
  }),
});
const projectDeleted = z.strictObject({
  ...projectAudit,
  type: z.literal('project.deleted.v1'),
  metadata: z.strictObject({
    projectId: UuidSchema,
    chatCount: z.number().int().nonnegative().safe(),
  }),
});
const chatShared = z.strictObject({
  ...projectAudit,
  type: z.literal('chat.shared.v1'),
  subjectUserId: UuidSchema,
  metadata: z.strictObject({ chatId: UuidSchema }),
});
const chatShareRevoked = z.strictObject({
  ...projectAudit,
  type: z.literal('chat.share_revoked.v1'),
  subjectUserId: UuidSchema,
  metadata: z.strictObject({ chatId: UuidSchema }),
});
// F7 document events (spec §10): metadata carries ids, sizes, version
// numbers, reason codes, and counts only — never names, object keys, text,
// checksums, or parser messages.
const documentReason = z.enum([
  'unsupported_type',
  'file_too_large',
  'batch_too_large',
  'too_many_files',
  'size_mismatch',
  'magic_mismatch',
  'checksum_mismatch',
  'scan_unavailable',
  'malware_detected',
  'invalid_pdf',
  'invalid_docx',
  'password_protected',
  'archive_limits',
  'xml_forbidden',
  'page_limit',
  'parser_timeout',
  'parser_memory',
  'processing_unavailable',
  'image_decode_failed',
  'conversion_failed',
  'ocr_failed',
  'preview_failed',
  'folder_depth_exceeded',
  'folder_name_collision',
  'folder_not_found',
  'move_cross_container',
  'target_not_accessible',
]);
const documentBase = {
  ...base,
  orgId: UuidSchema,
  actorUserId: UuidSchema.optional(),
};
const documentBlocked = z.strictObject({
  ...documentBase,
  type: z.literal('document.blocked.v1'),
  outcome: z.literal('failure'),
  metadata: z.strictObject({
    projectId: UuidSchema,
    documentId: UuidSchema,
    documentVersionId: UuidSchema,
    reason: documentReason,
  }),
});
const documentProcessingFailed = z.strictObject({
  ...documentBase,
  type: z.literal('document.processing_failed.v1'),
  outcome: z.literal('failure'),
  metadata: z.strictObject({
    projectId: UuidSchema,
    documentId: UuidSchema,
    documentVersionId: UuidSchema,
    reason: documentReason,
  }),
});
const documentCopied = z.strictObject({
  ...documentBase,
  type: z.literal('document.copied.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  metadata: z.strictObject({
    sourceDocumentId: UuidSchema,
    documentId: UuidSchema,
    targetProjectId: UuidSchema,
  }),
});
const documentRenamed = z.strictObject({
  ...documentBase,
  type: z.literal('document.renamed.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  metadata: z.strictObject({
    projectId: UuidSchema,
    documentId: UuidSchema,
  }),
});
const documentDownloaded = z.strictObject({
  ...documentBase,
  type: z.literal('document.downloaded.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  metadata: z.strictObject({
    projectId: UuidSchema,
    documentId: UuidSchema,
    documentVersionId: UuidSchema,
  }),
});
const editorContainerMetadata = z.union([
  z.strictObject({ projectId: UuidSchema }),
  z.strictObject({
    libraryScope: z.enum(['personal', 'firm']),
    libraryKind: z.enum(['files', 'templates']),
  }),
]);

function editorLockAudit(type: string, forced = false) {
  return z.strictObject({
    ...documentBase,
    type: z.literal(type),
    outcome: z.literal('success'),
    actorUserId: UuidSchema,
    metadata: z.intersection(
      editorContainerMetadata,
      z.strictObject({
        documentId: UuidSchema,
        ...(forced ? { holderUserId: UuidSchema } : {}),
      }),
    ),
  });
}
const documentEditorLockAcquired = editorLockAudit(
  'document.editor.lock_acquired.v1',
);
const documentEditorLockReleased = editorLockAudit(
  'document.editor.lock_released.v1',
);
function editorVersionAudit(
  type:
    | 'document.version.saved.v1'
    | 'document.version.restored.v1'
    | 'document.version.renamed.v1'
    | 'document.version.deleted.v1',
  withHash: boolean,
) {
  return z.strictObject({
    ...documentBase,
    type: z.literal(type),
    outcome: z.literal('success'),
    actorUserId: UuidSchema,
    metadata: z.intersection(
      editorContainerMetadata,
      z.strictObject({
        documentId: UuidSchema,
        documentVersionId: UuidSchema,
        ...(withHash
          ? {
              versionCount: z.number().int().nonnegative().safe(),
              sha256: z.string().regex(/^[a-f0-9]{64}$/u),
            }
          : type === 'document.version.deleted.v1'
            ? { versionCount: z.number().int().nonnegative().safe() }
            : {}),
      }),
    ),
  });
}
const documentVersionSaved = editorVersionAudit(
  'document.version.saved.v1',
  true,
);
const documentVersionRestored = editorVersionAudit(
  'document.version.restored.v1',
  true,
);
const documentVersionRenamed = editorVersionAudit(
  'document.version.renamed.v1',
  false,
);
const documentVersionDeleted = editorVersionAudit(
  'document.version.deleted.v1',
  false,
);
const documentEditorLockForceReleased = editorLockAudit(
  'document.editor.lock_force_released.v1',
  true,
);
const documentAiEditApplied = z.strictObject({
  ...documentBase,
  type: z.literal('document.ai_edit.applied.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  metadata: z.intersection(
    editorContainerMetadata,
    z.strictObject({
      documentId: UuidSchema,
      editId: UuidSchema,
      runId: UuidSchema,
      sourceVersionId: UuidSchema,
      resultVersionId: UuidSchema,
      revisionCount: z.number().int().nonnegative().safe(),
    }),
  ),
});
function documentAiEditDecision(
  type: 'document.ai_edit.accepted.v1' | 'document.ai_edit.rejected.v1',
) {
  return z.strictObject({
    ...documentBase,
    type: z.literal(type),
    outcome: z.literal('success'),
    actorUserId: UuidSchema,
    metadata: z.intersection(
      editorContainerMetadata,
      z.strictObject({
        documentId: UuidSchema,
        editId: UuidSchema,
        resultVersionId: UuidSchema,
        revisionCount: z.number().int().nonnegative().safe(),
      }),
    ),
  });
}
const documentAiEditAccepted = documentAiEditDecision(
  'document.ai_edit.accepted.v1',
);
const documentAiEditRejected = documentAiEditDecision(
  'document.ai_edit.rejected.v1',
);
const documentExported = z.strictObject({
  ...documentBase,
  type: z.literal('document.exported.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  metadata: z.intersection(
    editorContainerMetadata,
    z.strictObject({
      documentId: UuidSchema,
      documentVersionId: UuidSchema,
      format: z.enum(['docx', 'pdf']),
    }),
  ),
});
// F7.2 container extension: document lifecycle events fire for matter
// documents and library documents alike. The container is exactly one of the
// two shapes — a matter projectId XOR the library scope/kind pair — because a
// document lives in exactly one container universe.
const libraryContainer = {
  libraryScope: z.enum(['personal', 'firm']),
  libraryKind: z.enum(['files', 'templates']),
};
const documentViewed = z.strictObject({
  ...documentBase,
  type: z.literal('document.viewed.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  sessionId: UuidSchema,
  metadata: z.union([
    z.strictObject({
      projectId: UuidSchema,
      documentId: UuidSchema,
      documentVersionId: UuidSchema,
    }),
    z.strictObject({
      ...libraryContainer,
      documentId: UuidSchema,
      documentVersionId: UuidSchema,
    }),
  ]),
});
const documentDeleted = z.strictObject({
  ...documentBase,
  type: z.literal('document.deleted.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  metadata: z.union([
    z.strictObject({
      projectId: UuidSchema,
      documentId: UuidSchema,
      versionCount: z.number().int().nonnegative().safe(),
    }),
    z.strictObject({
      ...libraryContainer,
      documentId: UuidSchema,
      versionCount: z.number().int().nonnegative().safe(),
    }),
  ]),
});
// The cascade summary event carries counts metadata only — never folder or
// document names. folderCount includes the target folder itself and is at
// least one by construction; documentCount may be zero.
const folderDeleted = z.strictObject({
  ...documentBase,
  type: z.literal('folder.deleted.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  metadata: z.union([
    z.strictObject({
      projectId: UuidSchema,
      folderId: UuidSchema,
      folderCount: z.number().int().min(1).safe(),
      documentCount: z.number().int().nonnegative().safe(),
    }),
    z.strictObject({
      ...libraryContainer,
      folderId: UuidSchema,
      folderCount: z.number().int().min(1).safe(),
      documentCount: z.number().int().nonnegative().safe(),
    }),
  ]),
});
const documentDekCreated = z.strictObject({
  ...documentBase,
  type: z.literal('document.dek_created.v1'),
  outcome: z.literal('success'),
  metadata: z.strictObject({ dekId: UuidSchema }),
});
const enrichmentIds = {
  projectId: UuidSchema,
  documentId: UuidSchema,
  documentVersionId: UuidSchema,
};
const ocrFailureReason = z.enum([
  'source_missing',
  'artifact_missing',
  'artifact_store_failed',
  'invalid_args',
  'spawn_failed',
  'no_envelope',
  'envelope_malformed',
  'timeout',
  'driver_failed',
  'encrypted_pdf',
  'fillable_form',
  'input_invalid_pdf',
  'page_out_of_range',
  'hocr_missing',
  'ocrmypdf_failed',
  'ocrmypdf_spawn_failed',
  'output_missing',
  'ocr_failed',
]);
const documentOcrCompleted = z.strictObject({
  ...documentBase,
  type: z.literal('document.ocr_completed.v1'),
  outcome: z.literal('success'),
  metadata: z.strictObject({
    ...enrichmentIds,
    pagesDone: z.number().int().nonnegative().safe(),
    pagesTotal: z.number().int().nonnegative().safe(),
    lowConfidencePages: z.number().int().nonnegative().safe(),
  }),
});
const documentOcrFailed = z.strictObject({
  ...documentBase,
  type: z.literal('document.ocr_failed.v1'),
  outcome: z.literal('failure'),
  metadata: z.strictObject({ ...enrichmentIds, reason: ocrFailureReason }),
});
const documentOcrLimitReached = z.strictObject({
  ...documentBase,
  type: z.literal('document.ocr_limit_reached.v1'),
  outcome: z.literal('success'),
  metadata: z.strictObject({
    ...enrichmentIds,
    pagesTotal: z.number().int().nonnegative().safe(),
    pagesOverLimit: z.number().int().nonnegative().safe(),
  }),
});
const documentPreviewFailed = z.strictObject({
  ...documentBase,
  type: z.literal('document.preview_failed.v1'),
  outcome: z.literal('failure'),
  metadata: z.strictObject({
    ...enrichmentIds,
    reason: z.enum([
      'conversion_failed',
      'conversion_timeout',
      'conversion_unavailable',
      'source_missing',
    ]),
  }),
});
const documentKekRewrapped = z.strictObject({
  ...documentBase,
  type: z.literal('document.kek_rewrapped.v1'),
  outcome: z.literal('success'),
  metadata: z.strictObject({ dekId: UuidSchema }),
});
// F7.2 task 4 — move audit facts. Metadata carries the container and the ids
// of the move only — never names, object keys or content. The container arms
// mirror the database container CHECK exactly: a matter arm, a personal arm
// (owner required) or a firm arm (owner structurally null), so the zod
// contract and the SQL admission validator accept precisely the same events.
const documentMovedMetadata = z.union([
  z.strictObject({
    projectId: UuidSchema,
    documentId: UuidSchema,
    targetFolderId: UuidSchema.nullable(),
  }),
  z.strictObject({
    libraryScope: z.literal('personal'),
    libraryKind: z.enum(['files', 'templates']),
    libraryOwnerUserId: UuidSchema,
    documentId: UuidSchema,
    targetFolderId: UuidSchema.nullable(),
  }),
  z.strictObject({
    libraryScope: z.literal('firm'),
    libraryKind: z.enum(['files', 'templates']),
    libraryOwnerUserId: z.null(),
    documentId: UuidSchema,
    targetFolderId: UuidSchema.nullable(),
  }),
]);
const folderMovedMetadata = z.union([
  z.strictObject({
    projectId: UuidSchema,
    folderId: UuidSchema,
    targetFolderId: UuidSchema.nullable(),
  }),
  z.strictObject({
    libraryScope: z.literal('personal'),
    libraryKind: z.enum(['files', 'templates']),
    libraryOwnerUserId: UuidSchema,
    folderId: UuidSchema,
    targetFolderId: UuidSchema.nullable(),
  }),
  z.strictObject({
    libraryScope: z.literal('firm'),
    libraryKind: z.enum(['files', 'templates']),
    libraryOwnerUserId: z.null(),
    folderId: UuidSchema,
    targetFolderId: UuidSchema.nullable(),
  }),
]);
const documentMoved = z.strictObject({
  ...documentBase,
  type: z.literal('document.moved.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  metadata: documentMovedMetadata,
});
const folderMoved = z.strictObject({
  ...documentBase,
  type: z.literal('folder.moved.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  metadata: folderMovedMetadata,
});
const folderContainerMetadata = z.union([
  z.strictObject({
    projectId: UuidSchema,
    folderId: UuidSchema,
    parentFolderId: UuidSchema.nullable(),
  }),
  z.strictObject({
    libraryScope: z.enum(['personal', 'firm']),
    libraryKind: z.enum(['files', 'templates']),
    libraryOwnerUserId: UuidSchema.nullable(),
    folderId: UuidSchema,
    parentFolderId: UuidSchema.nullable(),
  }),
]);
const folderBase = {
  ...base,
  orgId: UuidSchema,
  actorUserId: UuidSchema,
  outcome: z.literal('success'),
};
const folderCreated = z.strictObject({
  ...folderBase,
  type: z.literal('folder.created.v1'),
  metadata: folderContainerMetadata,
});
const folderRenamed = z.strictObject({
  ...folderBase,
  type: z.literal('folder.renamed.v1'),
  metadata: folderContainerMetadata,
});
// F7.2 task 8 — upload audit facts are container-aware. 0079's admission
// validator enforces the exact container XOR per event: a matter arm, a
// personal-library arm (owner uuid) or a firm-library arm (owner structurally
// null). The zod union mirrors it arm-for-arm so the application can never
// emit an upload event the database would refuse.
const uploadContainerMetadata = <T extends z.ZodRawShape>(extra: T) =>
  z.union([
    z.strictObject({ projectId: UuidSchema, ...extra }),
    z.strictObject({
      libraryScope: z.literal('personal'),
      libraryKind: z.enum(['files', 'templates']),
      libraryOwnerUserId: UuidSchema,
      ...extra,
    }),
    z.strictObject({
      libraryScope: z.literal('firm'),
      libraryKind: z.enum(['files', 'templates']),
      libraryOwnerUserId: z.null(),
      ...extra,
    }),
  ]);

const documentUploaded = z.strictObject({
  ...documentBase,
  type: z.literal('document.uploaded.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  metadata: uploadContainerMetadata({
    documentId: UuidSchema,
    documentVersionId: UuidSchema,
    versionNumber: z.number().int().positive().safe(),
    sizeBytes: z.number().int().positive().safe(),
  }),
});

const documentVersionCreated = z.strictObject({
  ...documentBase,
  type: z.literal('document.version_created.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  metadata: uploadContainerMetadata({
    documentId: UuidSchema,
    documentVersionId: UuidSchema,
    versionNumber: z.number().int().positive().safe(),
  }),
});

const documentUploadRefused = z.strictObject({
  ...documentBase,
  type: z.literal('document.upload_refused.v1'),
  outcome: z.literal('refused'),
  actorUserId: UuidSchema,
  metadata: uploadContainerMetadata({ reason: documentReason }),
});

// F9 task 3 — memory audit facts are deliberately narrow: ids, scope,
// source/count/toggle facts and actor/envelope identifiers only. Memory
// content (K1) has no representable key in these metadata unions.
const memoryMetadata = <T extends z.ZodRawShape>(extra: T) =>
  z.union([
    z.strictObject({ scope: z.literal('user'), ...extra }),
    z.strictObject({
      scope: z.literal('project'),
      projectId: UuidSchema,
      ...extra,
    }),
  ]);
const memoryBase = {
  ...base,
  orgId: UuidSchema,
  outcome: z.literal('success'),
};
const memoryItemCreated = z.strictObject({
  ...memoryBase,
  type: z.literal('memory.item_created.v1'),
  actorUserId: UuidSchema,
  metadata: memoryMetadata({
    itemId: UuidSchema,
    source: z.enum(['manual', 'ai_proposed']),
  }),
});
const memoryItemUpdated = z.strictObject({
  ...memoryBase,
  type: z.literal('memory.item_updated.v1'),
  actorUserId: UuidSchema,
  metadata: memoryMetadata({ itemId: UuidSchema }),
});
const memoryItemDeleted = z.strictObject({
  ...memoryBase,
  type: z.literal('memory.item_deleted.v1'),
  actorUserId: UuidSchema,
  metadata: memoryMetadata({ itemId: UuidSchema }),
});
const memoryScopeCleared = z.strictObject({
  ...memoryBase,
  type: z.literal('memory.scope_cleared.v1'),
  actorUserId: UuidSchema,
  metadata: memoryMetadata({ count: z.number().int().min(0).max(100).safe() }),
});
const memoryScopeToggled = z.strictObject({
  ...memoryBase,
  type: z.literal('memory.scope_toggled.v1'),
  actorUserId: UuidSchema,
  metadata: memoryMetadata({ enabled: z.boolean() }),
});
const memoryProposalMetadata = memoryMetadata({
  runId: UuidSchema,
  operationId: UuidSchema,
  operation: z.enum(['add', 'update']),
  targetItemId: UuidSchema.optional(),
}).superRefine((metadata, context) => {
  if (metadata.operation === 'update' && !metadata.targetItemId)
    context.addIssue({
      code: 'custom',
      path: ['targetItemId'],
      message: 'Update proposals require targetItemId',
    });
  if (metadata.operation === 'add' && metadata.targetItemId)
    context.addIssue({
      code: 'custom',
      path: ['targetItemId'],
      message: 'Add proposals cannot carry targetItemId',
    });
});
const memoryProposalRejected = z.strictObject({
  ...memoryBase,
  type: z.literal('memory.proposal_rejected.v1'),
  actorUserId: UuidSchema,
  metadata: memoryProposalMetadata,
});
const memoryProposalExpired = z
  .strictObject({
    ...base,
    orgId: UuidSchema,
    type: z.literal('memory.proposal_expired.v1'),
    outcome: z.literal('failure'),
    metadata: memoryProposalMetadata,
  })
  .refine((event) => event.actorUserId === undefined, {
    message: 'Expired proposals have no actor',
  });

// F10 task 2 — workflow & quick-action audit facts carry ids, scope,
// visibility and role facts only. Titles, instructions, descriptions and
// prompts (K1) have no representable key in these metadata unions.
const workflowBase = {
  ...base,
  orgId: UuidSchema,
  outcome: z.literal('success'),
};
const workflowScopeMetadata = <T extends z.ZodRawShape>(extra: T) =>
  z.strictObject({
    scope: z.enum(['organization', 'personal']),
    workflowId: UuidSchema,
    ...extra,
  });
const workflowCreated = z.strictObject({
  ...workflowBase,
  type: z.literal('workflow.created.v1'),
  actorUserId: UuidSchema,
  metadata: workflowScopeMetadata({
    visibility: z.enum(['private', 'organization']),
  }),
});
const workflowUpdated = z.strictObject({
  ...workflowBase,
  type: z.literal('workflow.updated.v1'),
  actorUserId: UuidSchema,
  metadata: workflowScopeMetadata({}),
});
const workflowDeleted = z.strictObject({
  ...workflowBase,
  type: z.literal('workflow.deleted.v1'),
  actorUserId: UuidSchema,
  metadata: workflowScopeMetadata({}),
});
const workflowDuplicated = z.strictObject({
  ...workflowBase,
  type: z.literal('workflow.duplicated.v1'),
  actorUserId: UuidSchema,
  metadata: workflowScopeMetadata({ sourceWorkflowId: UuidSchema }),
});
const workflowShared = z.strictObject({
  ...workflowBase,
  type: z.literal('workflow.shared.v1'),
  actorUserId: UuidSchema,
  metadata: z.strictObject({
    workflowId: UuidSchema,
    targetUserId: UuidSchema,
    role: z.enum(['viewer', 'editor', 'owner']),
  }),
});
const workflowShareRevoked = z.strictObject({
  ...workflowBase,
  type: z.literal('workflow.share_revoked.v1'),
  actorUserId: UuidSchema,
  metadata: z.strictObject({
    workflowId: UuidSchema,
    targetUserId: UuidSchema,
  }),
});
const workflowVisibilityChanged = z.strictObject({
  ...workflowBase,
  type: z.literal('workflow.visibility_changed.v1'),
  actorUserId: UuidSchema,
  metadata: z.strictObject({
    workflowId: UuidSchema,
    visibility: z.enum(['private', 'organization']),
  }),
});
const quickActionCreated = z.strictObject({
  ...workflowBase,
  type: z.literal('quick_action.created.v1'),
  actorUserId: UuidSchema,
  metadata: z.strictObject({
    quickActionId: UuidSchema,
    workflowId: UuidSchema,
  }),
});
const quickActionUpdated = z.strictObject({
  ...workflowBase,
  type: z.literal('quick_action.updated.v1'),
  actorUserId: UuidSchema,
  metadata: z.strictObject({ quickActionId: UuidSchema }),
});
const quickActionDeleted = z.strictObject({
  ...workflowBase,
  type: z.literal('quick_action.deleted.v1'),
  actorUserId: UuidSchema,
  metadata: z.strictObject({ quickActionId: UuidSchema }),
});

const decimalCredits = z
  .string()
  .regex(/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/)
  .max(64);
const quotaChanged = z.strictObject({
  ...base,
  type: z.literal('organization.quota_changed.v1'),
  outcome: z.literal('success'),
  orgId: UuidSchema,
  actorUserId: UuidSchema,
  metadata: z.strictObject({
    action: z.enum(['set', 'raised', 'lowered', 'cleared']),
    previousMonthlyCreditLimit: decimalCredits.nullable(),
    monthlyCreditLimit: decimalCredits.nullable(),
  }),
});
const quotaAdmission = z.strictObject({
  ...base,
  type: z.literal('organization.quota_admission.v1'),
  outcome: z.enum(['success', 'refused']),
  orgId: UuidSchema,
  actorUserId: UuidSchema,
  metadata: z.strictObject({
    outcome: z.enum(['warning', 'blocked']),
    usageCredits: decimalCredits,
    monthlyCreditLimit: decimalCredits,
    ratioBasisPoints: z.number().int().min(0).max(1_000_000),
    thresholdBasisPoints: z.literal(8000),
    runId: UuidSchema.optional(),
  }),
});
const usageReconciliationCompleted = z.strictObject({
  ...base,
  type: z.literal('usage.reconciliation_completed.v1'),
  outcome: z.enum(['success', 'failure']),
  orgId: UuidSchema,
  metadata: z.strictObject({
    sweepId: UuidSchema,
    scanned: z.number().int().min(0).max(1_000_000),
    backfilled: z.number().int().min(0).max(1_000_000),
    failed: z.number().int().min(0).max(1_000_000),
    skipped: z.number().int().min(0).max(1_000_000),
    errorCode: z
      .string()
      .regex(/^[a-z][a-z0-9_]{0,63}$/)
      .optional(),
  }),
});
const auditExportBase = {
  ...base,
  orgId: UuidSchema,
  actorUserId: UuidSchema,
};
const exportFilterKind = z.enum([
  'type',
  'category',
  'outcome',
  'from',
  'to',
  'actor',
]);
const auditExportRequested = z.strictObject({
  ...auditExportBase,
  type: z.literal('audit.export_requested.v1'),
  outcome: z.literal('success'),
  metadata: z.strictObject({
    exportId: UuidSchema,
    scope: z.enum(['personal', 'organization']),
    filterKinds: z.array(exportFilterKind).max(5),
    actorFilter: z.boolean(),
    rowLimitVersion: z.literal(1),
  }),
});
const auditExportFinished = z.strictObject({
  ...auditExportBase,
  type: z.literal('audit.export_finished.v1'),
  outcome: z.enum(['success', 'failure']),
  metadata: z.strictObject({
    exportId: UuidSchema,
    scope: z.enum(['personal', 'organization']),
    status: z.enum(['completed', 'failed']),
    rowCount: z.number().int().min(0).max(100_000_000).optional(),
    byteCount: z.number().int().min(0).max(2_147_483_647).optional(),
    errorCode: z
      .string()
      .regex(/^[a-z][a-z0-9_]{0,63}$/)
      .optional(),
  }),
});
const auditExportDownloaded = z.strictObject({
  ...auditExportBase,
  type: z.literal('audit.export_downloaded.v1'),
  outcome: z.literal('success'),
  metadata: z.strictObject({
    exportId: UuidSchema,
    scope: z.enum(['personal', 'organization']),
    byteCount: z.number().int().min(0).max(2_147_483_647),
  }),
});

const legalHoldAudit = z
  .strictObject({
    ...base,
    type: z.enum([
      'legal_hold.set.v1',
      'legal_hold.lifted.v1',
      'legal_hold.override_lifted.v1',
    ]),
    outcome: z.literal('success'),
    orgId: UuidSchema,
    actorUserId: UuidSchema,
    metadata: z.strictObject({
      legalHoldId: UuidSchema,
      resourceType: z.enum(['project', 'document', 'tabular_review']),
      resourceId: UuidSchema,
      action: z.enum(['set', 'lifted', 'override']),
      basisNotePresent: z.boolean(),
      basisNoteLength: z.number().int().min(0).max(500),
    }),
  })
  .refine(
    (event) =>
      (event.type === 'legal_hold.set.v1' && event.metadata.action === 'set') ||
      (event.type === 'legal_hold.lifted.v1' &&
        event.metadata.action === 'lifted') ||
      (event.type === 'legal_hold.override_lifted.v1' &&
        event.metadata.action === 'override'),
    { message: 'Legal hold audit action does not match event type' },
  );

const retentionPolicyChanged = z.strictObject({
  ...base,
  type: z.literal('retention.policy_changed.v1'),
  outcome: z.literal('success'),
  orgId: UuidSchema,
  actorUserId: UuidSchema,
  metadata: z.strictObject({
    category: z.enum(['conversations', 'documents', 'aiResults']),
    action: z.enum(['set', 'cleared']),
    retentionDays: z.number().int().min(30).max(3650).nullable(),
  }),
});

const personalExportAudit = z
  .strictObject({
    ...base,
    type: z.enum([
      'personal_export.requested.v1',
      'personal_export.finished.v1',
      'personal_export.downloaded.v1',
    ]),
    outcome: z.literal('success'),
    orgId: UuidSchema,
    metadata: z.strictObject({
      exportId: UuidSchema,
      fileCount: z.number().int().min(0).max(100000).optional(),
      byteCount: z.number().int().min(0).max(2_147_483_647).optional(),
    }),
  })
  .refine(
    (event) =>
      (event.type !== 'personal_export.requested.v1' &&
        event.type !== 'personal_export.downloaded.v1') ||
      Boolean(event.actorUserId),
    { message: 'Personal export request/download requires an actor' },
  );

const lifecycleDeletionAudit = z
  .strictObject({
    ...base,
    type: z.enum([
      'deletion.completed.v1',
      'deletion.failed.v1',
      'organization.deletion_completed.v1',
      'account.deletion_completed.v1',
    ]),
    outcome: z.enum(['success', 'failure']),
    orgId: UuidSchema.optional(),
    metadata: z.strictObject({
      deletionJobId: UuidSchema,
      errorCode: z.string().min(1).max(120).optional(),
    }),
  })
  .refine(
    (event) =>
      ((event.type === 'deletion.completed.v1' ||
        event.type === 'organization.deletion_completed.v1' ||
        event.type === 'account.deletion_completed.v1') &&
        event.outcome === 'success' &&
        event.metadata.errorCode === undefined) ||
      (event.type === 'deletion.failed.v1' &&
        event.outcome === 'failure' &&
        event.metadata.errorCode !== undefined),
    { message: 'Deletion audit outcome does not match event type' },
  );

const retentionWarningCreated = z.strictObject({
  ...base,
  type: z.literal('retention.warning_created.v1'),
  outcome: z.literal('success'),
  orgId: UuidSchema,
  metadata: z.strictObject({
    batchId: UuidSchema,
    itemCount: z.number().int().min(1).max(100000),
  }),
});

const retentionSweepCompleted = z.strictObject({
  ...base,
  type: z.literal('retention.sweep_completed.v1'),
  outcome: z.literal('success'),
  orgId: UuidSchema,
  metadata: z.strictObject({
    executedCount: z.number().int().min(0).max(100000),
    heldCount: z.number().int().min(0).max(100000),
    cancelledCount: z.number().int().min(0).max(100000),
    failedCount: z.number().int().min(0).max(100000),
  }),
});

// F21 task 3 — skill audit facts carry ids, keys, scope/visibility/role
// facts only. Names, bodies, reference contents and descriptions (K1) have
// no representable key in these metadata unions. Lockstep with
// drizzle/0129_skill_audit.sql.
const SKILL_KEY_REGEX =
  /^(builtin:[a-z0-9]+(-[a-z0-9]+)*|custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const skillBase = {
  ...base,
  orgId: UuidSchema,
  outcome: z.literal('success'),
};
const skillScopeMetadata = <T extends z.ZodRawShape>(extra: T) =>
  z.strictObject({
    scope: z.enum(['organization', 'personal']),
    skillId: UuidSchema,
    ...extra,
  });
const skillCreated = z.strictObject({
  ...skillBase,
  type: z.literal('skill.created.v1'),
  actorUserId: UuidSchema,
  metadata: skillScopeMetadata({
    visibility: z.enum(['private', 'organization']),
  }),
});
const skillUpdated = z.strictObject({
  ...skillBase,
  type: z.literal('skill.updated.v1'),
  actorUserId: UuidSchema,
  metadata: skillScopeMetadata({}),
});
const skillDeleted = z.strictObject({
  ...skillBase,
  type: z.literal('skill.deleted.v1'),
  actorUserId: UuidSchema,
  metadata: skillScopeMetadata({}),
});
const skillShareChanged = z.strictObject({
  ...skillBase,
  type: z.literal('skill.share_changed.v1'),
  actorUserId: UuidSchema,
  metadata: z.strictObject({
    skillId: UuidSchema,
    targetUserId: UuidSchema,
    action: z.enum(['granted', 'updated', 'revoked']),
    role: z.enum(['viewer', 'editor', 'owner']).optional(),
  }),
});
const skillOrgToggle = z.strictObject({
  ...skillBase,
  type: z.literal('skill.org_toggle.v1'),
  actorUserId: UuidSchema,
  metadata: z.strictObject({
    scope: z.literal('organization'),
    skillId: UuidSchema,
    enabled: z.boolean(),
  }),
});
const skillMatterPinned = z.strictObject({
  ...skillBase,
  type: z.literal('skill.matter_pinned.v1'),
  actorUserId: UuidSchema,
  metadata: z.strictObject({
    skillKey: z.string().regex(SKILL_KEY_REGEX),
    projectId: UuidSchema,
  }),
});
const skillMatterUnpinned = z.strictObject({
  ...skillBase,
  type: z.literal('skill.matter_unpinned.v1'),
  actorUserId: UuidSchema,
  metadata: z.strictObject({
    skillKey: z.string().regex(SKILL_KEY_REGEX),
    projectId: UuidSchema,
  }),
});

const wordAddinHandoffTicketIssued = z.strictObject({
  ...base,
  type: z.literal('word_addin.handoff_ticket_issued.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  subjectUserId: UuidSchema,
  orgId: UuidSchema,
  // Never carries ticket, state, hash, or bearer material — the row id is the
  // only correlation fact (spec §4.2 no-plaintext constraint).
  metadata: z.strictObject({ ticketId: UuidSchema }),
});
const wordAddinHandoffTicketIssueDenied = z.strictObject({
  ...base,
  type: z.literal('word_addin.handoff_ticket_issue_denied.v1'),
  outcome: z.literal('failure'),
  orgId: UuidSchema.optional(),
  metadata: z.strictObject({
    reason: z.enum(['channel', 'validation', 'rate_limited']),
  }),
});
const wordAddinHandoffTicketExchanged = z.strictObject({
  ...base,
  type: z.literal('word_addin.handoff_ticket_exchanged.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  subjectUserId: UuidSchema,
  orgId: UuidSchema,
  // Correlation identifiers only — never ticket, state, hash, bearer, or
  // refresh material (spec §4.2 no-plaintext constraint).
  metadata: z.strictObject({ ticketId: UuidSchema, familyId: UuidSchema }),
});
const wordAddinHandoffTicketExchangeDenied = z.strictObject({
  ...base,
  type: z.literal('word_addin.handoff_ticket_exchange_denied.v1'),
  outcome: z.literal('failure'),
  orgId: UuidSchema.optional(),
  metadata: z.strictObject({
    reason: z.enum([
      'expired',
      'replay',
      'binding',
      'validation',
      'session',
      'membership',
      'rate_limited',
      'unavailable',
    ]),
  }),
});
const wordAddinRefreshRotated = z.strictObject({
  ...base,
  type: z.literal('word_addin.refresh_rotated.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  subjectUserId: UuidSchema,
  orgId: UuidSchema,
  metadata: z.strictObject({ familyId: UuidSchema }),
});
const wordAddinRefreshDenied = z.strictObject({
  ...base,
  type: z.literal('word_addin.refresh_denied.v1'),
  outcome: z.literal('failure'),
  orgId: UuidSchema.optional(),
  metadata: z.strictObject({
    reason: z.enum([
      'expired',
      'replay',
      'revoked',
      'session',
      'membership',
      'validation',
      'rate_limited',
      'unavailable',
    ]),
  }),
});
const wordAddinInsertionPackageRetrieved = z.strictObject({
  ...base,
  type: z.literal('word_addin.insertion_package_retrieved.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  subjectUserId: UuidSchema,
  sessionId: UuidSchema,
  orgId: UuidSchema,
  // Content-free by construction: identifiers and the fragment byte size
  // only — never document text, substitution content, or fragment bytes.
  metadata: z.strictObject({
    operationId: UuidSchema,
    runId: UuidSchema,
    fragmentBytes: z.number().int().min(1),
  }),
});
const wordAddinInsertionPackageDenied = z.strictObject({
  ...base,
  type: z.literal('word_addin.insertion_package_denied.v1'),
  outcome: z.literal('failure'),
  orgId: UuidSchema.optional(),
  metadata: z.strictObject({
    reason: z.enum([
      'unapproved',
      'stale',
      'foreign',
      'absent',
      'fragment_invalid',
      'unavailable',
    ]),
  }),
});
const wordAddinInsertionOutcomeReported = z.strictObject({
  ...base,
  type: z.literal('word_addin.insertion_outcome_reported.v1'),
  outcome: z.enum(['success', 'failure']),
  actorUserId: UuidSchema,
  subjectUserId: UuidSchema,
  sessionId: UuidSchema,
  orgId: UuidSchema,
  // Content-free outcome facts only: ids, method/outcome/failure code, and a
  // hash of the stored report for idempotence correlation.
  metadata: z.strictObject({
    operationId: UuidSchema,
    runId: UuidSchema,
    outcome: z.enum(['applied', 'failed', 'mixed_state']),
    method: z.enum(['ooxml_attributed', 'office_js_fallback', 'none']),
    outcomeHash: z.string().regex(/^[0-9a-f]{64}$/),
    failureCode: z.string().max(128).optional(),
  }),
});
const wordAddinSessionRevoked = z.strictObject({
  ...base,
  type: z.literal('word_addin.session_revoked.v1'),
  outcome: z.literal('success'),
  actorUserId: UuidSchema,
  subjectUserId: UuidSchema,
  orgId: UuidSchema,
  metadata: z.strictObject({ familyId: UuidSchema }),
});
export const AuditEventSchema = z.union([
  failed,
  success,
  organization,
  setup,
  account,
  security,
  settings,
  invitation,
  departure,
  roleChange,
  sessionChange,
  provisioning,
  disabledUser,
  sessionsRevoked,
  verificationResent,
  accountInvitationCreated,
  accountInvitationResent,
  accountInvitationCancelled,
  accountInvitationAccepted,
  organizationMembersViewed,
  adminActivated,
  aiRunStarted,
  aiRunFinished,
  aiToolOperation,
  aiApprovalDecided,
  aiQuestionDecided,
  chatCreated,
  chatMessageSent,
  chatRenamed,
  chatMessageEdited,
  chatMessageRegenerated,
  chatDeletion,
  chatMessageFeedback,
  projectCreated,
  projectSettings,
  projectInstructions,
  projectMemberAdded,
  projectMemberRole,
  projectMemberRemoved,
  projectDenyAdded,
  projectDenyLifted,
  projectDeleted,
  chatShared,
  chatShareRevoked,
  documentUploaded,
  documentUploadRefused,
  documentBlocked,
  documentProcessingFailed,
  documentVersionCreated,
  documentCopied,
  documentRenamed,
  documentDownloaded,
  documentEditorLockAcquired,
  documentEditorLockReleased,
  documentEditorLockForceReleased,
  documentVersionSaved,
  documentVersionRestored,
  documentVersionRenamed,
  documentVersionDeleted,
  documentExported,
  documentAiEditApplied,
  documentAiEditAccepted,
  documentAiEditRejected,
  documentViewed,
  documentDeleted,
  folderDeleted,
  documentDekCreated,
  documentOcrCompleted,
  documentOcrFailed,
  documentOcrLimitReached,
  documentPreviewFailed,
  documentKekRewrapped,
  documentMoved,
  folderMoved,
  folderCreated,
  folderRenamed,
  memoryItemCreated,
  memoryItemUpdated,
  memoryItemDeleted,
  memoryScopeCleared,
  memoryScopeToggled,
  memoryProposalRejected,
  memoryProposalExpired,
  workflowCreated,
  workflowUpdated,
  workflowDeleted,
  workflowDuplicated,
  workflowShared,
  workflowShareRevoked,
  workflowVisibilityChanged,
  quickActionCreated,
  quickActionUpdated,
  quickActionDeleted,
  subagentDelegationStarted,
  subagentDelegationFinished,
  subagentDelegationRefused,
  skillCreated,
  skillUpdated,
  skillDeleted,
  skillShareChanged,
  skillOrgToggle,
  skillMatterPinned,
  skillMatterUnpinned,
  quotaChanged,
  quotaAdmission,
  usageReconciliationCompleted,
  auditExportRequested,
  auditExportFinished,
  auditExportDownloaded,
  legalHoldAudit,
  retentionPolicyChanged,
  personalExportAudit,
  retentionWarningCreated,
  retentionSweepCompleted,
  lifecycleDeletionAudit,
  wordAddinHandoffTicketIssued,
  wordAddinHandoffTicketIssueDenied,
  wordAddinHandoffTicketExchanged,
  wordAddinHandoffTicketExchangeDenied,
  wordAddinRefreshRotated,
  wordAddinRefreshDenied,
  wordAddinInsertionPackageRetrieved,
  wordAddinInsertionPackageDenied,
  wordAddinInsertionOutcomeReported,
  wordAddinSessionRevoked,
  tabularReviewAction,
]);
export type AuditEvent = z.infer<typeof AuditEventSchema>;
export type OrgAuditEvent = AuditEvent & { orgId: string };

export function validateAuditEvent(event: unknown): AuditEvent {
  const result = AuditEventSchema.safeParse(event);
  if (!result.success) throw new Error('Invalid audit event');
  return result.data;
}
export function correlateEmail(
  normalizedEmail: string,
  secret: string,
  identifier: string,
): { subjectHmac: string; keyId: string } {
  if (!keyId.safeParse(identifier).success || Buffer.byteLength(secret) < 32)
    throw new Error('Invalid audit correlation configuration');
  return {
    subjectHmac: createHmac('sha256', secret)
      .update('lexon.audit.email.v1\0')
      .update(identifier)
      .update('\0')
      .update(normalizeEmail(normalizedEmail))
      .digest('hex'),
    keyId: identifier,
  };
}
