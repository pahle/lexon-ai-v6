import { createHash } from 'node:crypto';
import type { EditorPort, EditorSubstitution } from '@lexon/contracts';

/** Typed uniform rejection for every insertion-package failure mode. */
export class AddinInsertionError extends Error {
  constructor() {
    super(ADDIN_INSERTION_UNAVAILABLE);
    this.name = 'AddinInsertionError';
  }
}

/**
 * F19 task 9 insertion package (spec §4.7/§4.8, adjudicated): the ONLY path
 * that generates fragments for insertion. Invariants:
 * - No fragment exists before approval — the editor worker is never invoked
 *   for unapproved, undecided, rejected, expired, foreign, or absent
 *   operations, nor while the snapshot is stale.
 * - Snapshot freshness is revalidated against live document state on every
 *   retrieval; repeated retrieval while freshness holds regenerates a
 *   semantically equivalent fragment (never byte-identical — revision w:date
 *   attributes record actual generation time).
 * - Fragment bytes are returned in flight only: never persisted, never
 *   logged, never written to any artifact.
 * - Every failure is the identical typed rejection — the endpoint is no
 *   oracle into proposal state, organization membership, or staleness.
 */

export interface AddinInsertionCaller {
  readonly orgId: string;
  readonly userId: string;
  /** The verified bearer session — audit attribution, never authority. */
  readonly sessionId?: string;
}

export interface AddinInsertionDocumentPort {
  load(
    caller: AddinInsertionCaller,
    documentId: string,
  ): Promise<{
    bytes: Uint8Array;
    snapshotHash: string;
  } | null>;
}

export interface AddinInsertionOperationPort {
  load(
    caller: AddinInsertionCaller,
    operationId: string,
  ): Promise<{
    readonly id: string;
    readonly orgId: string;
    readonly runId: string;
    readonly decision: string | null;
    readonly toolName: string;
    readonly args: unknown;
    readonly snapshotHash: string;
  } | null>;
}

export const ADDIN_INSERTION_UNAVAILABLE = 'addin_insertion_unavailable';

function unavailable(): never {
  throw new AddinInsertionError();
}

interface WordInsertionArgs {
  readonly documentId: string;
  readonly documentSha256: string;
  readonly targetFingerprint: string;
  readonly substitutions: readonly EditorSubstitution[];
}

const HASH_PATTERN = /^[0-9a-f]{64}$/;

function parseArgs(args: unknown): WordInsertionArgs {
  if (!args || typeof args !== 'object') unavailable();
  const candidate = args as Record<string, unknown>;
  if (
    typeof candidate['documentId'] !== 'string' ||
    typeof candidate['documentSha256'] !== 'string' ||
    !HASH_PATTERN.test(candidate['documentSha256']) ||
    typeof candidate['targetFingerprint'] !== 'string' ||
    !HASH_PATTERN.test(candidate['targetFingerprint']) ||
    !Array.isArray(candidate['substitutions']) ||
    candidate['substitutions'].length === 0
  )
    unavailable();
  return {
    documentId: candidate['documentId'],
    documentSha256: candidate['documentSha256'],
    targetFingerprint: candidate['targetFingerprint'],
    substitutions: candidate['substitutions'] as readonly EditorSubstitution[],
  };
}

/**
 * The approved target fingerprint binds the exact target text: sha256 over
 * the concatenated substitution find strings in order. Recomputed at
// retrieval — a proposal whose approved text differs fails uniformly.
 */
export function insertionTargetFingerprint(
  substitutions: readonly EditorSubstitution[],
): string {
  return createHash('sha256')
    .update(
      substitutions.map((substitution) => substitution.find).join('\n'),
      'utf8',
    )
    .digest('hex');
}

export type AddinInsertionDenialReason =
  | 'unapproved'
  | 'stale'
  | 'foreign'
  | 'absent'
  | 'fragment_invalid'
  | 'unavailable';

export interface AddinInsertionAuditSink {
  retrieved(
    caller: AddinInsertionCaller,
    event: { operationId: string; runId: string; fragmentBytes: number },
  ): Promise<void>;
  denied(
    caller: AddinInsertionCaller,
    event: { reason: AddinInsertionDenialReason },
  ): Promise<void>;
}

export class AddinInsertionService {
  constructor(
    private readonly dependencies: {
      readonly editor: EditorPort;
      readonly documents: AddinInsertionDocumentPort;
      readonly operations: AddinInsertionOperationPort;
      readonly authorFor: (
        caller: AddinInsertionCaller,
      ) => Promise<string> | string;
      readonly audit?: AddinInsertionAuditSink;
    },
  ) {}

  /** Internal precision, external uniformity: the exact gate is audited
   * org-internally, then the identical typed rejection is thrown — the
   * caller never learns which gate failed. */
  private async deny(
    caller: AddinInsertionCaller,
    reason: AddinInsertionDenialReason,
  ): Promise<never> {
    try {
      await this.dependencies.audit?.denied(caller, { reason });
    } catch {
      // Audit failure must never convert a denial into a disclosure or a
      // success — the uniform rejection proceeds regardless.
    }
    unavailable();
  }

  async retrievePackage(
    caller: AddinInsertionCaller,
    input: { readonly runId: string; readonly operationId: string },
  ): Promise<{
    readonly ooxml: string;
    readonly bytes: number;
    readonly sha256: string;
    readonly revisionCount: number;
  }> {
    const operation = await this.dependencies.operations.load(
      caller,
      input.operationId,
    );
    // Uniform rejection: absent, foreign-tenant, wrong-run, or unapproved
    // operations are indistinguishable.
    if (!operation || operation.orgId !== caller.orgId) {
      await this.deny(caller, operation ? 'foreign' : 'absent');
      unavailable();
    }
    if (
      operation.runId !== input.runId ||
      operation.decision !== 'approve' ||
      operation.toolName !== 'word_insertion'
    ) {
      await this.deny(caller, 'unapproved');
      unavailable();
    }
    const args = parseArgs(operation.args);
    // The approved target fingerprint is revalidated before any document or
    // worker access — a tampered or mismatched proposal fails cheapest-first.
    if (
      insertionTargetFingerprint(args.substitutions) !== args.targetFingerprint
    ) {
      await this.deny(caller, 'unapproved');
      unavailable();
    }
    const document = await this.dependencies.documents.load(
      caller,
      args.documentId,
    );
    // Document/version freshness: the current bytes must hash exactly to the
    // approved version facts. Any mutation — anywhere in the document —
    // makes the reference stale, and a stale or vanished document never
    // reaches the worker (spec §4.7.4, v1 fail-closed).
    if (!document) {
      await this.deny(caller, 'absent');
      unavailable();
    }
    if (
      createHash('sha256').update(document.bytes).digest('hex') !==
      args.documentSha256
    ) {
      await this.deny(caller, 'stale');
      unavailable();
    }
    // Editor failures (missing/ambiguous anchors, invalid or oversized
    // fragments) are indistinguishable at the boundary — uniform rejection.
    try {
      const revised = await this.dependencies.editor.applySuggestions({
        bytes: document.bytes,
        author: await this.dependencies.authorFor(caller),
        substitutions: args.substitutions,
      });
      const fragment = await this.dependencies.editor.buildFragment({
        bytes: revised.bytes,
        revisionAnchor: revised.revisionAnchor,
      });
      // Success audit lands before disclosure — content-free identifiers
      // and byte size only.
      try {
        await this.dependencies.audit?.retrieved(caller, {
          operationId: operation.id,
          runId: operation.runId,
          fragmentBytes: fragment.bytes,
        });
      } catch {
        // Audit failure must never block a legitimate disclosure.
      }
      return fragment;
    } catch (error) {
      if (error instanceof AddinInsertionError) throw error;
      // Temporary CI diagnosis: editor error messages are bounded internal
      // codes and never contain document, substitution, or fragment content.
      console.error(
        'word insertion fragment generation failed',
        error instanceof Error ? error.message : typeof error,
      );
      await this.deny(caller, 'fragment_invalid');
      unavailable();
    }
  }
}
