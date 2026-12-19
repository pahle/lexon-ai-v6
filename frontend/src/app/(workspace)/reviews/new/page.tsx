'use client';

import { useMemo } from 'react';
import { useWorkspace } from '@/components/shell/workspace-provider';
import { LoadingState } from '@/components/states';
import { TabularNewReviewPage } from '@/components/tabular/tabular-new-review-page';
import { createTabularClient } from '@/lib/tabular-api';

export default function TabularNewReviewRoute() {
  const { identity } = useWorkspace();
  const client = useMemo(() => createTabularClient({ baseUrl: '/api' }), []);
  if (!identity) return <LoadingState label="Verifying your workspace…" />;
  return <TabularNewReviewPage client={client} />;
}
