'use client';

import { useMemo } from 'react';
import { useWorkspace } from '@/components/shell/workspace-provider';
import { LoadingState } from '@/components/states';
import { TabularReviewsPage } from '@/components/tabular/tabular-reviews-page';
import { createTabularClient } from '@/lib/tabular-api';

export default function TabularReviewsRoute() {
  const { identity } = useWorkspace();
  const client = useMemo(() => createTabularClient({ baseUrl: '/api' }), []);
  if (!identity) return <LoadingState label="Verifying your workspace…" />;
  return <TabularReviewsPage client={client} />;
}
