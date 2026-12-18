import Script from 'next/script';
import { loadWorkspaceBootstrap } from '../../../lib/workspace-bootstrap';
import { HandoffClient } from './handoff-client';

export const metadata = {
  title: 'Lexon sign-in | Lexon',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

/**
 * F19 task 5 handoff route: the ONLY surface in the web application that
 * loads Office.js (spec §4.2 — isolated to this dialog route, never in the
 * general shell). The page is a thin composition over the continuation,
 * planning, and messenger modules.
 */
export default async function WordAddinHandoffPage() {
  const bootstrap = await loadWorkspaceBootstrap();
  return (
    <>
      <Script
        src="https://appsforoffice.microsoft.com/lib/1/hosted/office.js"
        strategy="beforeInteractive"
      />
      <HandoffClient bootstrapStatus={bootstrap.status} />
    </>
  );
}
