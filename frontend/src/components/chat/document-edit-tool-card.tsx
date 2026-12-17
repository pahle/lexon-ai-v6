'use client';

import { useEffect, useMemo, useState, type FC } from 'react';
import { useRouter } from 'next/navigation';
import {
  DocumentEditDecisionResultSchema,
  DocumentEditListResultSchema,
  EditorRevisionAnchorSchema,
  type DocumentEditCard,
  type DocumentEditDecisionInput,
  type DocumentEditDecisionResult,
} from '@lexon/contracts';
import { DocumentEditDecisionCard } from '@/components/chat/document-edit-card';
import { parseJsonResponse, requestJson } from '@/lib/request-json';

interface EditDocumentOutput {
  readonly edit: DocumentEditCard;
  readonly documentId: string;
  readonly documentName?: string;
  readonly projectId?: string;
  readonly libraryScope?: string;
  readonly libraryKind?: string;
}

function asRecord(value: unknown) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Reads the bounded, content-free metadata edit_document stores as its tool
 * result. Substitution find/replace/context strings are never part of this
 * shape and are ignored even if a malformed legacy row carries them. */
export function readEditDocumentOutput(
  output: unknown,
): EditDocumentOutput | null {
  const record = asRecord(output);
  if (!record || record.status !== 'pending_decision') return null;
  const anchor = EditorRevisionAnchorSchema.safeParse(record.revisionAnchor);
  const editId = record.editId;
  const documentId = record.documentId;
  const sourceVersionId = record.sourceVersionId;
  const runId = record.runId;
  const createdAt = record.createdAt;
  if (
    !anchor.success ||
    typeof editId !== 'string' ||
    typeof documentId !== 'string' ||
    typeof sourceVersionId !== 'string' ||
    typeof runId !== 'string' ||
    typeof createdAt !== 'string'
  )
    return null;
  const resultVersionId =
    typeof record.resultVersionId === 'string' ? record.resultVersionId : null;
  const edit: DocumentEditCard = {
    editId,
    status: 'pending',
    reasonSummary:
      typeof record.reasonSummary === 'string' ? record.reasonSummary : null,
    revisionAnchor: anchor.data,
    decidedByUserId: null,
    decidedAt: null,
    createdAt,
    sourceVersionId,
    resultVersionId,
    runId,
  };
  return {
    edit,
    documentId,
    ...(typeof record.documentName === 'string'
      ? { documentName: record.documentName }
      : {}),
    ...(typeof record.projectId === 'string'
      ? { projectId: record.projectId }
      : {}),
    ...(typeof record.libraryScope === 'string'
      ? { libraryScope: record.libraryScope }
      : {}),
    ...(typeof record.libraryKind === 'string'
      ? { libraryKind: record.libraryKind }
      : {}),
  };
}

function editorBase(output: EditDocumentOutput) {
  const documentId = encodeURIComponent(output.documentId);
  if (output.projectId)
    return `/api/projects/${encodeURIComponent(output.projectId)}/documents/${documentId}/editor`;
  if (output.libraryScope && output.libraryKind)
    return `/api/library/${encodeURIComponent(output.libraryScope)}/${encodeURIComponent(output.libraryKind)}/documents/${documentId}/editor`;
  return null;
}

function documentPath(output: EditDocumentOutput) {
  const documentId = encodeURIComponent(output.documentId);
  const focusEdit = encodeURIComponent(output.edit.editId);
  if (output.projectId)
    return `/matters/${encodeURIComponent(output.projectId)}/documents/${documentId}?focusEdit=${focusEdit}`;
  if (output.libraryScope && output.libraryKind)
    return `/library/${encodeURIComponent(output.libraryScope)}/${encodeURIComponent(output.libraryKind)}/documents/${documentId}?focusEdit=${focusEdit}`;
  return null;
}

const invalid = () => new Error('The edit decision could not be saved.');

/**
 * Durable chat-thread card for an applied edit_document operation. The tool
 * result is immutable, so the card refreshes the edit row through the real
 * editor API; accepted/rejected state therefore survives reloads instead of
 * being inferred from the stale operation output.
 */
export const DocumentEditToolCard: FC<{ readonly output: unknown }> = ({
  output,
}) => {
  const router = useRouter();
  const parsed = useMemo(() => readEditDocumentOutput(output), [output]);
  const base = parsed ? editorBase(parsed) : null;
  const [remoteEdit, setRemoteEdit] = useState<DocumentEditCard | null>(null);
  const [decision, setDecision] = useState<DocumentEditDecisionResult | null>(
    null,
  );

  useEffect(() => {
    if (!parsed || !base) return;
    let cancelled = false;
    void requestJson(`${base}/edits`, {}, invalid)
      .then(async (response) => {
        if (!response.ok) throw invalid();
        return parseJsonResponse(
          response,
          DocumentEditListResultSchema,
          invalid,
        );
      })
      .then((list) => {
        if (cancelled) return;
        setRemoteEdit(
          list.edits.find((edit) => edit.editId === parsed.edit.editId) ?? null,
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [base, parsed]);

  if (!parsed || !base) return null;
  const edit: DocumentEditCard = decision
    ? {
        ...parsed.edit,
        status: decision.status,
        decidedAt: decision.decidedAt,
        revisionAnchor: decision.revisionAnchor,
      }
    : (remoteEdit ?? parsed.edit);

  const decide = async (
    editId: string,
    nextDecision: DocumentEditDecisionInput['decision'],
  ) => {
    const response = await requestJson(
      `${base}/edits/${encodeURIComponent(editId)}/decision`,
      { method: 'POST', body: { decision: nextDecision } },
      invalid,
    );
    if (!response.ok) throw invalid();
    setDecision(
      await parseJsonResponse(
        response,
        DocumentEditDecisionResultSchema,
        invalid,
      ),
    );
  };

  return (
    <DocumentEditDecisionCard
      edit={edit}
      onDecide={decide}
      {...(parsed.documentName ? { documentName: parsed.documentName } : {})}
      onJump={() => {
        const href = parsed ? documentPath(parsed) : null;
        if (href) router.push(href);
      }}
    />
  );
};
