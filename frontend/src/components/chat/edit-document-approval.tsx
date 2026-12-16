import type { FC } from 'react';

function asSubstitutions(input: Record<string, unknown> | undefined) {
  const value = input?.substitutions;
  return Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> =>
          typeof item === 'object' && item !== null,
      )
    : [];
}

function plural(count: number, singular: string) {
  return `${count} ${singular}${count === 1 ? '' : 's'}`;
}

/** Content-free approval fields for edit_document. Substitution find/replace
 * and context strings are document content and must never enter chrome,
 * analytics, console output, or expandable generic JSON-like rows. */
export const EditDocumentApprovalFields: FC<{
  readonly input: Record<string, unknown> | undefined;
  readonly display?: Record<string, unknown> | undefined;
}> = ({ input, display }) => {
  const substitutions = asSubstitutions(input);
  const reasons = [
    ...new Set(
      substitutions
        .map((item) => item.reason)
        .filter(
          (reason): reason is string =>
            typeof reason === 'string' && reason.trim().length > 0,
        ),
    ),
  ].join('; ');
  const nestedDisplay =
    input?.display !== null &&
    typeof input?.display === 'object' &&
    !Array.isArray(input.display)
      ? (input.display as Record<string, unknown>)
      : undefined;
  const effectiveDisplay = { ...(display ?? {}), ...(nestedDisplay ?? {}) };
  const documentName =
    typeof effectiveDisplay.documentName === 'string'
      ? effectiveDisplay.documentName
      : null;
  const versionId =
    typeof input?.versionId === 'string' ? input.versionId : null;
  const targetVersionLabel =
    typeof effectiveDisplay.targetVersionLabel === 'string'
      ? effectiveDisplay.targetVersionLabel
      : null;
  const rows: Array<[string, string]> = [
    ['Document', documentName ?? 'Selected DOCX document'],
    ...(targetVersionLabel
      ? [['Target version', targetVersionLabel] as [string, string]]
      : versionId
        ? [['Target version', `${versionId.slice(0, 8)}…`] as [string, string]]
        : []),
    ['Substitutions', plural(substitutions.length, 'bounded replacement')],
    ...(reasons ? [['Reason', reasons] as [string, string]] : []),
  ];
  return (
    <dl className="bg-muted mx-3 mt-1 flex flex-col gap-1 rounded-[10px] px-3 py-2.5">
      {rows.map(([label, value]) => (
        <div
          key={label}
          className="flex items-baseline gap-4 text-sm max-md:flex-col max-md:gap-0"
        >
          <dt className="text-muted-foreground w-[110px] shrink-0 max-md:w-auto">
            {label}
          </dt>
          <dd className="text-foreground min-w-0 break-words max-md:mb-1.5">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
};
