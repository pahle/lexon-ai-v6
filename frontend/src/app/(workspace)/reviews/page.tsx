'use client';

import { useMemo } from 'react';
import { useWorkspace } from '@/components/shell/workspace-provider';
import { LoadingState } from '@/components/states/page-states';
import { TabularReviewsPage } from '@/components/tabular/tabular-reviews-page';
import { createTabularClient } from '@/lib/tabular-api';

export default function TabularReviewsRoute() {
  const { identity } = useWorkspace();
  const client = useMemo(() => createTabularClient({ baseUrl: '/api' }), []);
  if (!identity) return <LoadingState message="Verifying your workspace…" />;
  return <TabularReviewsPage client={client} />;
}
