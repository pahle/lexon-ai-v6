'use client';

import { Fragment, useState } from 'react';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  SearchIcon,
} from 'lucide-react';
import type { ChatSearchActivityData } from '@lexon/contracts';

function numberValue(record: Record<string, unknown> | null, key: string) {
  const value = record?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function arrayLength(record: Record<string, unknown> | null, key: string) {
  const value = record?.[key];
  return Array.isArray(value) ? value.length : 0;
}

function coverageNumbers(coverage: Record<string, unknown> | null) {
  if (coverage && typeof coverage.totalDocuments === 'number') {
    return {
      total: numberValue(coverage, 'totalDocuments'),
      indexed: numberValue(coverage, 'searchedDocuments'),
      pending: arrayLength(coverage, 'processing'),
      failed: arrayLength(coverage, 'failed'),
      ocrIncomplete: arrayLength(coverage, 'ocrIncomplete'),
      newerProcessing: arrayLength(coverage, 'newerProcessing'),
    };
  }
  return {
    total: numberValue(coverage, 'total'),
    indexed: numberValue(coverage, 'indexed'),
    pending: numberValue(coverage, 'pending'),
    failed: numberValue(coverage, 'failed'),
    ocrIncomplete:
      numberValue(coverage, 'ocrIncomplete') +
      numberValue(coverage, 'ocr_incomplete'),
    newerProcessing: 0,
  };
}

const scopeCopy: Record<ChatSearchActivityData['scopeLabel'], string> = {
  all_accessible: 'all accessible documents',
  matter: 'matter documents',
  personal_library: 'your personal library',
  firm_library: 'the firm library',
  document: 'the selected document',
};

function plural(count: number, singular: string, pluralized = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralized}`;
}

function coverageWarningCopy({
  unavailable,
  total,
  pending,
  failed,
}: {
  readonly unavailable: number;
  readonly total: number;
  readonly pending: number;
  readonly failed: number;
}) {
  // In the partitive "X of Y documents", X is the subject: it controls the
  // verb. Y only controls whether the document noun itself is singular.
  const documentLabel = total === 1 ? 'document' : 'documents';
  const verb = unavailable === 1 ? 'is' : 'are';
  return `${unavailable} of ${total} ${documentLabel} ${verb} not yet searchable — ${pending} still indexing, ${failed} failed.`;
}

function expansionCopy(
  expansion: NonNullable<
    ChatSearchActivityData['interpretation']
  >['expansions'][number],
) {
  const abbreviated =
    expansion.source.toLocaleLowerCase('en-US') ===
    expansion.abbreviation.toLocaleLowerCase('en-US');
  return abbreviated
    ? `“${expansion.source}” widened to “${expansion.expansion}”`
    : `“${expansion.source}” also matched as “${expansion.abbreviation}”`;
}

function interpretationCopy(
  interpretation: NonNullable<ChatSearchActivityData['interpretation']>,
) {
  const parts = [plural(interpretation.keywordCount, 'keyword')];
  if (interpretation.articleReferenceCount > 0)
    parts.push(
      plural(interpretation.articleReferenceCount, 'article reference'),
    );
  let copy = parts.join(' + ');
  if (interpretation.expansions.length > 0)
    copy += ` · ${interpretation.expansions.map(expansionCopy).join('; ')}`;
  if (interpretation.truncatedExpansions > 0)
    copy += ` · ${plural(interpretation.truncatedExpansions, 'further expansion')} not applied`;
  return copy;
}

function Field({ label, value }: { label: string; value: string | number }) {
  return (
    <Fragment>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 max-md:mb-1.5">{value}</dd>
    </Fragment>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-muted flex flex-col rounded-xl px-3.5 pt-2.5 pb-3 text-sm leading-normal">
      <p className="text-muted-foreground mb-1.5 text-[12.5px] font-medium">
        {title}
      </p>
      <dl className="grid grid-cols-[230px_1fr] gap-x-4 gap-y-1 max-md:grid-cols-1 max-md:gap-0">
        {children}
      </dl>
    </div>
  );
}

/** r22 search-activity row: the same quiet one-line disclosure language as
 * the F5 tool rows, with coverage expressed in document counts and never as
 * absence proof or raw engine output. */
export function ChatSearchActivityRow({
  activity,
  defaultOpen = false,
}: {
  readonly activity: ChatSearchActivityData;
  readonly defaultOpen?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultOpen);
  const coverage = coverageNumbers(activity.coverage);
  const unavailable = coverage.pending + coverage.failed;
  const incompleteCoverage =
    activity.coverage !== null && unavailable > 0 && coverage.total > 0;
  const failed = activity.errorCategory !== null;
  const Chevron = expanded ? ChevronDownIcon : ChevronRightIcon;
  const countLabel =
    activity.matchCount === 1
      ? '1 match'
      : activity.matchCount === 0
        ? 'No matches'
        : `${activity.matchCount} matches`;

  return (
    <div className="my-1 flex max-w-[640px] flex-col gap-2.5">
      <button
        type="button"
        data-search-activity
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
        className="text-muted-foreground inline-flex max-w-full items-center gap-[7px] self-start text-left text-[15px] leading-[1.5]"
      >
        {failed ? (
          <CircleAlertIcon
            aria-hidden="true"
            className="size-[15px] shrink-0 text-(--lexon-red-text)"
          />
        ) : (
          <SearchIcon aria-hidden="true" className="size-[15px] shrink-0" />
        )}
        <span className="min-w-0 truncate">
          {failed
            ? 'Document search was unavailable'
            : `Searched ${scopeCopy[activity.scopeLabel]}:`}{' '}
          {!failed ? (
            <strong className="text-foreground font-medium">
              {countLabel}
            </strong>
          ) : null}
        </span>
        <Chevron aria-hidden="true" className="size-3.5 shrink-0" />
      </button>
      {activity.matchCount === 0 && incompleteCoverage ? (
        <p
          data-coverage-warning
          className="flex items-center gap-1.5 text-sm text-(--lexon-warning)"
        >
          <CircleAlertIcon aria-hidden="true" className="size-3.5 shrink-0" />
          {coverageWarningCopy({
            unavailable,
            total: coverage.total,
            pending: coverage.pending,
            failed: coverage.failed,
          })}
        </p>
      ) : null}
      {expanded ? (
        <div data-search-activity-detail className="flex flex-col gap-2">
          <Section title="Search">
            <Field
              label="Scope"
              value={
                activity.scopeLabel === 'matter'
                  ? 'Matter documents'
                  : scopeCopy[activity.scopeLabel]
              }
            />
            {activity.queryText ? (
              <Field label="Query" value={activity.queryText} />
            ) : null}
            {activity.interpretation ? (
              <Field
                label="Interpreted as"
                value={interpretationCopy(activity.interpretation)}
              />
            ) : null}
            {activity.errorCategory ? (
              <Field
                label="Error"
                value={activity.errorCategory.replaceAll('_', ' ')}
              />
            ) : null}
          </Section>
          <Section title="Matches and coverage">
            <Field
              label="Keyword matches"
              value={activity.armStats.fullText ?? 0}
            />
            <Field
              label="Citation-pattern matches"
              value={activity.armStats.trigram ?? 0}
            />
            <Field
              label="After merging duplicates"
              value={activity.matchCount}
            />
            {activity.coverage ? (
              <>
                <Field
                  label="Indexed"
                  value={`${coverage.indexed} of ${coverage.total} documents`}
                />
                <Field label="Still indexing" value={coverage.pending} />
                <Field label="Failed to index" value={coverage.failed} />
                <Field label="OCR-incomplete" value={coverage.ocrIncomplete} />
                {coverage.newerProcessing > 0 ? (
                  <Field
                    label="Newer versions processing"
                    value={coverage.newerProcessing}
                  />
                ) : null}
              </>
            ) : (
              <Field label="Coverage" value="Unavailable" />
            )}
          </Section>
        </div>
      ) : null}
    </div>
  );
}
