'use client';
import { useEffect, useState } from 'react';
import type * as contracts from '@lexon/contracts';
import { DecimalCreditsSchema } from '@lexon/contracts';
import { usageAuditApi } from '@/lib/usage-audit-api';
import { emitQuotaBlocked, emitQuotaCleared } from '@/lib/quota-events';
import { Button } from '../ui/button';
import { Input } from '../ui/input';

export function UsageSettings({
  organizationName = 'this organization',
}: {
  organizationName?: string | undefined;
}) {
  const [summary, setSummary] = useState<contracts.UsageSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [limit, setLimit] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const load = () => {
    setError(null);
    usageAuditApi.usage().then(
      (value) => {
        setSummary(value);
        setLimit(value.monthlyCreditLimit ?? '');
      },
      () => setError('Usage details could not be loaded.'),
    );
  };
  useEffect(load, []);
  if (error)
    return <State title="Usage unavailable" body={error} retry={load} />;
  if (!summary)
    return <State title="Loading usage" body="Reading exact monthly usage…" />;
  const unlimited = summary.monthlyCreditLimit === null;
  const ratio = summary.ratioBasisPoints ?? 0;
  const percent = unlimited ? 0 : Math.round(ratio / 100);
  const stateLabel = unlimited
    ? 'Unlimited budget'
    : ratio >= 10000
      ? 'Limit reached'
      : ratio >= 8000
        ? 'Warning threshold reached'
        : 'Within budget';
  const stateNote =
    ratio >= 10000
      ? 'New AI runs are blocked until the budget is raised or the next UTC month starts. Runs already in progress finish.'
      : ratio >= 8000
        ? 'New runs still start. Organization owners and admins are warned before admission once usage reaches 80%.'
        : 'Usage resets at the start of each UTC month. Exact AI provider credits are recorded after each AI step.';
  const monthLabel = new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(summary.periodStart));
  const saveLimit = async (value: string | null) => {
    setBusy(true);
    setFormError(null);
    try {
      const next = await usageAuditApi.setLimit(value);
      setSummary(next);
      setLimit(next.monthlyCreditLimit ?? '');
      if ((next.ratioBasisPoints ?? 0) >= 10000) emitQuotaBlocked(next);
      else emitQuotaCleared();
    } catch {
      setFormError('The usage limit could not be saved.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <header>
        <h2 className="font-serif text-xl">Usage</h2>
        <p className="text-sm text-muted-foreground">
          Exact monthly AI credit usage for {organizationName}. No prompts,
          documents, or message content are stored in the usage ledger.
        </p>
      </header>
      <section className="rounded-lg border p-5">
        <div className="flex items-end justify-between gap-4">
          <div>
            <div className="text-3xl font-semibold tabular-nums">
              {summary.usedCredits}
            </div>
            <div className="text-sm text-muted-foreground">
              credits used{' '}
              {unlimited
                ? 'with no monthly limit'
                : `of ${summary.monthlyCreditLimit}`}{' '}
              in {monthLabel} (UTC)
            </div>
          </div>
          <div
            data-slot="usage-state"
            className={`rounded-lg border px-3 py-2 text-right text-sm font-medium ${ratio >= 10000 ? 'text-lexon-status-danger' : ratio >= 8000 ? 'text-lexon-verification-review' : 'text-lexon-verification-verified'}`}
          >
            {stateLabel}
            <div className="text-xs font-normal text-muted-foreground">
              {unlimited ? 'no monthly limit' : `${percent}% used`}
            </div>
          </div>
        </div>
        {!unlimited ? (
          <>
            <div className="mt-5 h-2 rounded-full bg-muted">
              <div
                data-slot="usage-progress"
                className={`h-2 rounded-full ${ratio >= 10000 ? 'bg-lexon-status-danger' : ratio >= 8000 ? 'bg-lexon-status-warning' : 'bg-primary'}`}
                style={{ width: `${Math.min(100, ratio / 100)}%` }}
              />
            </div>
            <div className="mt-2 flex justify-between text-xs text-muted-foreground">
              <span>0</span>
              <span>80% warning</span>
              <span>100% block</span>
            </div>
          </>
        ) : null}
        {ratio >= 8000 ? (
          <div
            className={`mt-4 rounded-lg border p-3 text-sm ${ratio >= 10000 ? 'border-lexon-status-danger/30 text-lexon-status-danger' : 'border-lexon-status-warning/30 text-lexon-verification-review'}`}
          >
            <div className="font-medium">
              {ratio >= 10000
                ? 'New runs are currently blocked.'
                : 'Usage is above the 80% warning threshold.'}
            </div>
            <p className="mt-1">{stateNote}</p>
          </div>
        ) : (
          <p className="mt-4 text-sm text-muted-foreground">{stateNote}</p>
        )}
      </section>
      {summary.canManage ? (
        <form
          className="rounded-lg border p-5"
          onSubmit={async (event) => {
            event.preventDefault();
            const value = limit.trim();
            if (
              value !== '' &&
              !DecimalCreditsSchema.safeParse(value).success
            ) {
              setFormError('Enter a non-negative decimal credit limit.');
              return;
            }
            await saveLimit(value === '' ? null : value);
          }}
        >
          <h3 className="font-medium">Monthly budget</h3>
          {formError ? (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {formError}
            </p>
          ) : null}
          <div className="mt-4 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <label
                htmlFor="monthly-credit-limit"
                className="text-sm font-medium"
              >
                Monthly credit limit
              </label>
              <p className="text-sm text-muted-foreground">
                Changes apply immediately to new runs. In-flight runs always
                finish.
              </p>
            </div>
            <Input
              id="monthly-credit-limit"
              inputMode="decimal"
              value={limit}
              onChange={(event) => {
                setLimit(event.target.value);
                setFormError(null);
              }}
              placeholder="1000"
              aria-label="Monthly credit limit"
              aria-invalid={Boolean(formError)}
              className="w-36 shrink-0 text-right"
            />
          </div>
          <div className="mt-4 flex items-start justify-between gap-3 border-t pt-4">
            <div className="min-w-0">
              <div className="text-sm font-medium">Unlimited</div>
              <p className="text-sm text-muted-foreground">
                Clear the limit to disable quota blocking for this organization.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={busy || unlimited}
              onClick={() => void saveLimit(null)}
            >
              Clear limit
            </Button>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setLimit(summary.monthlyCreditLimit ?? '');
                setFormError(null);
              }}
            >
              Cancel
            </Button>
            <Button disabled={busy} type="submit">
              Save budget
            </Button>
          </div>
        </form>
      ) : (
        <p className="rounded-lg border p-4 text-sm text-muted-foreground">
          Only organization owners and admins can change the monthly budget.
        </p>
      )}
      <section className="rounded-lg border p-4">
        <h3 className="font-medium">Metering</h3>
        <div className="mt-2 flex items-start justify-between gap-4">
          <div>
            <div className="text-sm font-medium">Exact provider cost</div>
            <p className="text-sm text-muted-foreground">
              Credits come from exact AI provider accounting after each AI step.
              Missing usage rows are reconciled hourly from generation metadata.
            </p>
          </div>
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium">
            Exact
          </span>
        </div>
      </section>
    </div>
  );
}
function State({
  title,
  body,
  retry,
}: {
  title: string;
  body: string;
  retry?: () => void;
}) {
  return (
    <div className="flex min-h-48 flex-col justify-center gap-3">
      <h2 className="font-serif text-xl">{title}</h2>
      <p className="text-sm text-muted-foreground">{body}</p>
      {retry ? (
        <Button className="w-fit" variant="outline" onClick={retry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}
