'use client';
import { useEffect, useState } from 'react';
import type * as contracts from '@lexon/contracts';
import { DecimalCreditsSchema } from '@lexon/contracts';
import { usageAuditApi } from '@/lib/usage-audit-api';
import { emitQuotaBlocked, emitQuotaCleared } from '@/lib/quota-events';
import { Button } from '../ui/button';
import { Input } from '../ui/input';

export function UsageSettings() {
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
  const saveLimit = async (value: string | null) => {
    setBusy(true);
    setFormError(null);
    try {
      const next = await usageAuditApi.setLimit(value);
      setSummary(next);
      setLimit(next.monthlyCreditLimit ?? '');
      if ((next.ratioBasisPoints ?? 0) >= 10000) emitQuotaBlocked();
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
          Exact credits for the current UTC calendar month. No prompts,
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
              credits used since{' '}
              {new Date(summary.periodStart).toLocaleDateString('en-US', {
                month: 'long',
                day: 'numeric',
                timeZone: 'UTC',
              })}{' '}
              UTC
            </div>
          </div>
          <div className="text-right text-sm">
            {unlimited
              ? 'Unlimited monthly budget'
              : `${summary.monthlyCreditLimit} credit limit`}
          </div>
        </div>
        {!unlimited ? (
          <>
            <div className="mt-5 h-2 rounded-full bg-muted">
              <div
                className={`h-2 rounded-full ${ratio >= 10000 ? 'bg-destructive' : ratio >= 8000 ? 'bg-amber-500' : 'bg-primary'}`}
                style={{ width: `${Math.min(100, ratio / 100)}%` }}
              />
            </div>
            <div className="mt-2 flex justify-between text-xs text-muted-foreground">
              <span>0%</span>
              <span>80% warning</span>
              <span>100%</span>
            </div>
          </>
        ) : null}
        {ratio >= 10000 ? (
          <p className="mt-4 text-sm text-destructive">
            The monthly budget is exhausted. New runs are blocked; runs already
            in progress finish.
          </p>
        ) : ratio >= 8000 ? (
          <p className="mt-4 text-sm text-amber-700 dark:text-amber-400">
            Usage is at or above the 80% warning threshold.
          </p>
        ) : null}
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
          <h3 className="font-medium">Monthly credit budget</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Changes apply to new run admissions immediately and are audited.
            Runs already in progress always finish.
          </p>
          {formError ? (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {formError}
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Input
              inputMode="decimal"
              value={limit}
              onChange={(event) => {
                setLimit(event.target.value);
                setFormError(null);
              }}
              placeholder="Leave empty for unlimited"
              aria-label="Monthly credit limit"
              aria-invalid={Boolean(formError)}
            />
            <Button
              type="button"
              variant="outline"
              disabled={busy || unlimited}
              onClick={() => void saveLimit(null)}
            >
              Clear limit
            </Button>
            <span className="flex-1" />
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
      <p className="text-xs text-muted-foreground">
        Usage is reconciled hourly from OpenRouter generation metadata when
        provider terminal metadata is incomplete.
      </p>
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
