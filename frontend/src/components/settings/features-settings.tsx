'use client';

import { useEffect, useState } from 'react';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { SettingsHeading } from './settings-section';
import type { FeaturesApi, FeatureState } from '@/lib/features-api';

/**
 * F11 Settings → Features (spec S10, approved r25): one row per optional
 * feature with the plain-language privacy explanation — queries and the
 * addresses of pages Lexon reads leave Lexon for an external provider;
 * documents never do. The section hides entirely when the deployment is
 * unconfigured (available=false is indistinguishable from the feature not
 * existing). Toggle OFF shows the muted consequences copy mirroring the
 * memory-disabled pattern.
 */
export function FeaturesSettings({ client }: { readonly client: FeaturesApi }) {
  const [state, setState] = useState<FeatureState | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let cancelled = false;
    client
      .webResearch()
      .then((loaded) => {
        if (!cancelled) setState(loaded);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [client]);

  const toggle = async (enabled: boolean) => {
    if (state === null || pending) return;
    setPending(true);
    try {
      setState(await client.setWebResearch(enabled));
    } catch {
      // The toggle snaps back because state is only replaced on success.
    } finally {
      setPending(false);
    }
  };

  return (
    <div data-feature-settings>
      <SettingsHeading
        id="features"
        title="Features"
        description="Optional capabilities you control. They are off unless you turn them on."
      />
      {failed ? (
        <p role="alert" className="text-sm text-(--lexon-red-text)">
          We could not load feature settings. Try again in a moment.
        </p>
      ) : state === null ? (
        <Skeleton className="h-16 w-full rounded-xl" />
      ) : !state.available ? (
        <div className="border-border rounded-xl border px-4 py-3.5">
          <p className="text-[15px] font-medium">
            Web research <Badge variant="secondary">Unavailable</Badge>
          </p>
          <p className="text-muted-foreground mt-1 text-sm leading-normal">
            Web research is not configured on this Lexon deployment. The
            deployment operator can configure a search provider to make it
            available. Until then Lexon answers from your documents and its
            training knowledge only.
          </p>
        </div>
      ) : (
        <>
          <div className="border-border flex items-center justify-between gap-4 rounded-xl border px-4 py-3.5">
            <div className="min-w-0">
              <p className="text-[15px] font-medium">
                Web research{' '}
                <Badge variant="secondary">
                  {state.enabled ? 'On' : 'Off'}
                </Badge>
              </p>
              <p className="text-muted-foreground mt-1 text-sm leading-normal">
                Let Lexon search the public web and read public pages when
                answering. Search queries and the addresses of pages Lexon reads
                leave Lexon and go to an external search provider — never
                include client or matter details in what you ask it to research.
                Your documents are never sent.
              </p>
            </div>
            <Switch
              data-feature-web-research
              checked={state.enabled}
              disabled={pending}
              onCheckedChange={(checked) => void toggle(checked)}
              aria-label="Web research"
            />
          </div>
          {!state.enabled ? (
            <p
              data-feature-off-copy
              className="text-muted-foreground mt-3 rounded-xl bg-muted px-4 py-3 text-sm leading-normal"
            >
              Web research is off. Lexon answers from your documents and its
              training knowledge only.
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
