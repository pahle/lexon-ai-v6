'use client';
import { useEffect, useState } from 'react';
import type { QuotaAdmission, UsageSummary } from '@lexon/contracts';
import { usageAuditApi } from './usage-audit-api';
import { settingsHref } from '@/components/settings/settings-url';

export type QuotaUxState =
  | { kind: 'warning'; admission: QuotaAdmission }
  | { kind: 'blocked'; summary?: UsageSummary }
  | null;
const EVENT = 'lexon:quota-admission';

export function emitQuotaWarning(admission: QuotaAdmission) {
  if (typeof window !== 'undefined')
    window.dispatchEvent(
      new CustomEvent(EVENT, { detail: { kind: 'warning', admission } }),
    );
}
export function emitQuotaBlocked(summary?: UsageSummary) {
  if (typeof window !== 'undefined')
    window.dispatchEvent(
      new CustomEvent(EVENT, {
        detail: { kind: 'blocked', ...(summary ? { summary } : {}) },
      }),
    );
}
export function emitQuotaCleared() {
  if (typeof window !== 'undefined')
    window.dispatchEvent(new CustomEvent(EVENT, { detail: null }));
}
let usageProbe: ReturnType<typeof usageAuditApi.usage> | null = null;
let quotaListenerCount = 0;
function probeUsage() {
  usageProbe ??= usageAuditApi.usage().finally(() => {
    usageProbe = null;
  });
  return usageProbe;
}
export function useQuotaUxState(): QuotaUxState {
  const [state, setState] = useState<QuotaUxState>(null);
  useEffect(() => {
    const listener = (event: Event) =>
      setState((event as CustomEvent<QuotaUxState>).detail);
    let active = true;
    quotaListenerCount += 1;
    document.documentElement.dataset.lexonQuotaListenerReady = 'true';
    probeUsage().then(
      (summary) => {
        if (active && (summary.ratioBasisPoints ?? 0) >= 10000)
          setState({ kind: 'blocked', summary });
      },
      () => undefined,
    );
    window.addEventListener(EVENT, listener);
    return () => {
      active = false;
      window.removeEventListener(EVENT, listener);
      quotaListenerCount = Math.max(0, quotaListenerCount - 1);
      if (quotaListenerCount === 0)
        delete document.documentElement.dataset.lexonQuotaListenerReady;
    };
  }, []);
  return state;
}
export function QuotaNotice({
  state,
  organizationName = 'The organization',
}: {
  state: QuotaUxState;
  organizationName?: string | undefined;
}) {
  if (!state) return null;
  const usageHref =
    typeof window === 'undefined'
      ? '/workspace?settings=usage'
      : settingsHref(window.location.href, 'usage');
  const membersHref =
    typeof window === 'undefined'
      ? '/workspace?settings=members'
      : settingsHref(window.location.href, 'members');
  const action = (
    <a
      className="inline-flex h-8 items-center rounded-md border border-current/25 px-3 text-sm font-medium"
      href={usageHref}
    >
      Open Usage settings
    </a>
  );
  if (state.kind === 'blocked')
    return (
      <div
        role="alert"
        className="border-destructive/30 bg-destructive/10 text-destructive mb-3 rounded-lg border p-3 text-sm"
      >
        <div className="font-medium">Monthly credit limit reached</div>
        <p className="mt-1">
          {state.summary?.ratioBasisPoints != null
            ? `${organizationName} has used ${Math.round(state.summary.ratioBasisPoints / 100)}% of its monthly credit budget. `
            : `${organizationName} has reached its monthly credit budget. `}
          New AI runs are blocked until an owner or admin raises the budget, or
          the next UTC month starts. Runs already in progress will finish.
        </p>
        <span className="mt-2 flex flex-wrap gap-2">
          {action}
          <a
            className="inline-flex h-8 items-center rounded-md border border-current/25 px-3 text-sm font-medium"
            href={membersHref}
          >
            Ask an admin to raise the budget
          </a>
        </span>
      </div>
    );
  return (
    <div
      role="status"
      className="border-amber-500/30 bg-amber-500/10 mb-3 rounded-lg border p-3 text-sm text-amber-800 dark:text-amber-300"
    >
      <div className="font-medium">Usage warning</div>
      <p className="mt-1">
        {organizationName} has used{' '}
        {(state.admission.ratioBasisPoints / 100).toFixed(0)}% of its monthly
        credit budget. This run can start; owners and admins may want to review
        the budget in Settings → Usage.
      </p>
      {action}
    </div>
  );
}
