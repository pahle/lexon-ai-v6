'use client';
import { useEffect, useState } from 'react';
import type { QuotaAdmission } from '@lexon/contracts';
import { usageAuditApi } from './usage-audit-api';

export type QuotaUxState =
  { kind: 'warning'; admission: QuotaAdmission } | { kind: 'blocked' } | null;
const EVENT = 'lexon:quota-admission';

export function emitQuotaWarning(admission: QuotaAdmission) {
  if (typeof window !== 'undefined')
    window.dispatchEvent(
      new CustomEvent(EVENT, { detail: { kind: 'warning', admission } }),
    );
}
export function emitQuotaBlocked() {
  if (typeof window !== 'undefined')
    window.dispatchEvent(
      new CustomEvent(EVENT, { detail: { kind: 'blocked' } }),
    );
}
export function emitQuotaCleared() {
  if (typeof window !== 'undefined')
    window.dispatchEvent(new CustomEvent(EVENT, { detail: null }));
}
let usageProbe: ReturnType<typeof usageAuditApi.usage> | null = null;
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
    probeUsage().then(
      (summary) => {
        if (active && (summary.ratioBasisPoints ?? 0) >= 10000)
          setState({ kind: 'blocked' });
      },
      () => undefined,
    );
    window.addEventListener(EVENT, listener);
    return () => {
      active = false;
      window.removeEventListener(EVENT, listener);
    };
  }, []);
  return state;
}
export function QuotaNotice({ state }: { state: QuotaUxState }) {
  if (!state) return null;
  if (state.kind === 'blocked')
    return (
      <div
        role="alert"
        className="border-destructive/30 bg-destructive/10 text-destructive mb-3 rounded-lg border p-3 text-sm"
      >
        The organization monthly credit budget is exhausted. Raise the budget in
        Settings → Usage or contact an organization admin. Runs already in
        progress will finish.
      </div>
    );
  return (
    <div
      role="status"
      className="border-amber-500/30 bg-amber-500/10 mb-3 rounded-lg border p-3 text-sm text-amber-800 dark:text-amber-300"
    >
      Organization usage is at{' '}
      {(state.admission.ratioBasisPoints / 100).toFixed(0)}% of the monthly
      credit budget. This run was admitted; new runs may be blocked at 100%.
    </div>
  );
}
