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

export interface AddinInsertionDocumentPort {
  load(documentId: string): Promise<{
    bytes: Uint8Array;
    snapshotHash: string;
  } | null>;
}

export interface AddinInsertionOperationPort {
  load(operationId: string): Promise<{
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
  readonly substitutions: readonly EditorSubstitution[];
}

function parseArgs(args: unknown): WordInsertionArgs {
  if (!args || typeof args !== 'object') unavailable();
  const candidate = args as Record<string, unknown>;
  if (
    typeof candidate['documentId'] !== 'string' ||
    !Array.isArray(candidate['substitutions']) ||
    candidate['substitutions'].length === 0
  )
    unavailable();
  return {
    documentId: candidate['documentId'],
    substitutions: candidate['substitutions'] as readonly EditorSubstitution[],
  };
}

export class AddinInsertionService {
  constructor(
    private readonly dependencies: {
      readonly editor: EditorPort;
      readonly documents: AddinInsertionDocumentPort;
      readonly operations: AddinInsertionOperationPort;
      readonly author: string;
    },
  ) {}

  async retrievePackage(
    caller: { readonly orgId: string; readonly userId: string },
    input: { readonly runId: string; readonly operationId: string },
  ): Promise<{
    readonly ooxml: string;
    readonly bytes: number;
    readonly sha256: string;
    readonly revisionCount: number;
  }> {
    const operation = await this.dependencies.operations.load(
      input.operationId,
    );
    // Uniform rejection: absent, foreign-tenant, wrong-run, or unapproved
    // operations are indistinguishable.
    if (
      !operation ||
      operation.orgId !== caller.orgId ||
      operation.runId !== input.runId ||
      operation.decision !== 'approve' ||
      operation.toolName !== 'word_insertion'
    )
      unavailable();
    const args = parseArgs(operation.args);
    const document = await this.dependencies.documents.load(args.documentId);
    // Snapshot revalidation happens BEFORE any worker invocation — a stale
    // or vanished document must never reach fragment generation.
    if (!document || document.snapshotHash !== operation.snapshotHash)
      unavailable();
    const revised = await this.dependencies.editor.applySuggestions({
      bytes: document.bytes,
      author: this.dependencies.author,
      substitutions: args.substitutions,
    });
    return this.dependencies.editor.buildFragment({
      bytes: revised.bytes,
      revisionAnchor: revised.revisionAnchor,
    });
  }
}
