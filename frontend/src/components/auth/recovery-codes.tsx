'use client';
import { useState } from 'react';
import { AuthCard } from './auth-card';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';

async function copyText(value: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const area = document.createElement('textarea');
  area.value = value;
  document.body.append(area);
  area.select();
  document.execCommand('copy');
  area.remove();
}

export function RecoveryCodes({
  codes,
  onDismiss,
  headingLevel = 2,
  showBrandFooter = true,
}: {
  codes: readonly string[];
  onDismiss: () => void;
  headingLevel?: 1 | 2 | 3;
  showBrandFooter?: boolean;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = codes.join('\n');
  return (
    <AuthCard
      title="Save your recovery codes"
      headingLevel={headingLevel}
      showBrandFooter={showBrandFooter}
      description="Save these codes somewhere secure. Each code can be used once. They will not be shown again."
    >
      <section
        data-testid="recovery-codes"
        aria-label="Recovery codes"
        className="flex flex-col gap-4"
      >
        <ol className="grid gap-2 rounded-lg border border-border bg-muted/45 p-3 sm:grid-cols-2">
          {codes.map((code) => (
            <li key={code}>
              <code className="block rounded-md bg-background px-2.5 py-2 text-center font-mono text-[13px] tracking-[0.03em] break-all">
                {code}
              </code>
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void copyText(text).then(() => setCopied(true));
            }}
          >
            {copied ? 'Copied' : 'Copy codes'}
          </Button>
          <Button
            type="button"
            variant="outline"
            nativeButton={false}
            render={
              <a
                href={`data:text/plain;charset=utf-8,${encodeURIComponent(text)}`}
                download="lexon-recovery-codes.txt"
              />
            }
          >
            Download codes
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => window.print()}
          >
            Print codes
          </Button>
        </div>
        <label className="flex items-start gap-2.5 text-sm leading-[1.45]">
          <Checkbox
            className="mt-0.5"
            checked={confirmed}
            onCheckedChange={(checked) => setConfirmed(checked === true)}
          />
          <span>I saved these recovery codes in a safe place.</span>
        </label>
        <Button onClick={onDismiss} disabled={!confirmed}>
          I saved my recovery codes
        </Button>
      </section>
    </AuthCard>
  );
}
