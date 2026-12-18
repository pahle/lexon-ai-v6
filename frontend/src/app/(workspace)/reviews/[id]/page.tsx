'use client';

import { use, useMemo } from 'react';
import { useWorkspace } from '@/components/shell/workspace-provider';
import { LoadingState } from '@/components/states/page-states';
import { TabularReviewPage } from '@/components/tabular/tabular-review-page';
import { createTabularClient } from '@/lib/tabular-api';

export default function TabularReviewRoute({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const { identity } = useWorkspace();
  const client = useMemo(() => createTabularClient({ baseUrl: '/api' }), []);
  if (!identity) return <LoadingState message="Verifying your workspace…" />;
  return <TabularReviewPage client={client} reviewId={id} />;
}
