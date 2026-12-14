'use client';

import { Fragment, useState } from 'react';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  SparklesIcon,
} from 'lucide-react';
import type {
  SkillLoadActivityData,
  SkillReferenceActivityData,
} from '@lexon/contracts';
import { ActivitySection } from './web-search-activity';

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <Fragment>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 max-md:mb-1.5">{value}</dd>
    </Fragment>
  );
}

const scopeLabel = (scope: SkillLoadActivityData['scope']) =>
  scope === 'built_in'
    ? 'Built-in'
    : scope === 'organization'
      ? 'Organization'
      : scope === 'personal'
        ? 'Personal'
        : 'Unavailable';

/** r28 skill activity rows disclose only metadata. The body/reference text is
 * model input, not a user-facing citation, so the expansion names what was
 * loaded without copying skill content into the transcript surface. */
export function SkillActivityRow({
  data,
  reference,
  defaultOpen = false,
}: {
  readonly data: SkillLoadActivityData | SkillReferenceActivityData;
  readonly reference: boolean;
  readonly defaultOpen?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultOpen);
  const failed = data.state === 'error';
  const Chevron = expanded ? ChevronDownIcon : ChevronRightIcon;
  const label = reference
    ? `Read reference: ${'path' in data ? data.path.replace(/^references\//, '') : data.skillName}`
    : `Loaded skill: ${data.skillName}`;
  return (
    <div className="my-1 flex max-w-[640px] flex-col gap-2.5">
      <button
        type="button"
        data-skill-activity
        data-state={data.state}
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
          <SparklesIcon aria-hidden="true" className="size-[15px] shrink-0" />
        )}
        <span className="min-w-0 truncate">
          {failed ? 'Skill activity unavailable' : label}
        </span>
        <Chevron aria-hidden="true" className="size-3.5 shrink-0" />
      </button>
      {expanded ? (
        <div data-skill-activity-detail className="flex flex-col gap-2">
          <ActivitySection title={reference ? 'Reference read' : 'Skill'}>
            <Field label="Skill" value={data.skillName} />
            {!reference ? <Field label="Name" value={data.skillName} /> : null}
            {'scope' in data && data.scope ? (
              <Field label="Scope" value={scopeLabel(data.scope)} />
            ) : null}
            {'path' in data ? <Field label="Path" value={data.path} /> : null}
            {data.errorKind ? (
              <Field label="Error" value={data.errorKind} />
            ) : null}
            <Field label="Result" value="Loaded once for this run" />
          </ActivitySection>
        </div>
      ) : null}
    </div>
  );
}
