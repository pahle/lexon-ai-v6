// F12 browser acceptance: real compose services and production delegation,
// cancellation, persistence, SSE projection, and hydration. Only the model is
// scripted by chat-worker-main.mjs.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { authenticateApi } from './identity-support.js';
import { containerId, descriptor, docker } from './runtime-support.js';

type Activity = {
  childRunId: string | null;
  title: string;
  status:
    | 'queued'
    | 'running'
    | 'completed'
    | 'incomplete'
    | 'failed'
    | 'cancelled'
    | 'refused';
  stepCount: number;
};
type Assistant = {
  runId?: string;
  status?: string;
  subagentActivity?: Activity[];
  operations?: Array<{ toolName?: string; output?: unknown }>;
};
type Tree = { messages: Array<{ role: string } & Assistant> };
type DelegationRow = Pick<Activity, 'childRunId' | 'title' | 'status'>;

async function identity(page: Page, apiUrl: string) {
  const headers = await authenticateApi(page.request, {
    name: 'F12 subagents',
    email: `f12-subagents-${randomUUID()}@example.test`,
  });
  const response = await page.request.post(
    `${apiUrl}/api/identity/onboarding/complete`,
    { headers, data: {} },
  );
  expect(response.status()).toBe(204);
  return headers;
}

async function sendPrompt(page: Page, publicUrl: string, marker: string) {
  await page.goto(`${publicUrl}/workspace`);
  const composer = page.getByRole('textbox', { name: 'Message input' });
  await expect(composer).toBeVisible();
  await composer.fill(
    `${marker} Compare vendor agreement termination risk [f12-case:${randomUUID()}]`,
  );
  await composer.press('Enter');
  await expect(page).toHaveURL(/\/chats\/[0-9a-f-]{36}$/i);
  return new URL(page.url()).pathname.split('/').at(-1)!;
}

async function assistant(
  page: Page,
  apiUrl: string,
  chatId: string,
  headers: Record<string, string>,
): Promise<Assistant | undefined> {
  const response = await page.request.get(`${apiUrl}/api/chats/${chatId}`, {
    headers,
  });
  expect(response.ok()).toBe(true);
  const tree = (await response.json()) as Tree;
  return tree.messages.filter((message) => message.role === 'assistant').at(-1);
}

async function psql(sql: string) {
  return docker([
    'exec',
    await containerId('postgres'),
    'sh',
    '-c',
    'export PGPASSWORD="$POSTGRES_PASSWORD"; exec psql -U postgres -d lexon -v ON_ERROR_STOP=1 -At -c "$0"',
    sql,
  ]);
}

async function activeParentRunId(
  page: Page,
  apiUrl: string,
  chatId: string,
  headers: Record<string, string>,
) {
  let runId: string | undefined;
  await expect
    .poll(
      async () => {
        runId = (await assistant(page, apiUrl, chatId, headers))?.runId;
        return runId;
      },
      { timeout: 30_000 },
    )
    .toBeTruthy();
  return runId!;
}

async function delegationRows(parentRunId: string): Promise<DelegationRow[]> {
  if (!/^[0-9a-f-]{36}$/iu.test(parentRunId))
    throw new Error('Invalid parent run id');
  const output = await psql(
    `SELECT coalesce(child_run_id::text,'') || '|' || title || '|' || status
     FROM app.ai_delegations
     WHERE parent_run_id='${parentRunId}'
     ORDER BY created_at,delegation_id`,
  );
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [childRunId, title, status] = line.split('|');
      return {
        childRunId: childRunId || null,
        title: title ?? '',
        status: status as Activity['status'],
      };
    });
}

async function awaitDelegationRows(
  parentRunId: string,
  count: number,
  statuses: readonly Activity['status'][],
  requireChildRunIds = false,
) {
  let found: DelegationRow[] | undefined;
  await expect
    .poll(
      async () => {
        const rows = await delegationRows(parentRunId);
        found =
          rows.length >= count &&
          rows.every((row) => statuses.includes(row.status)) &&
          (!requireChildRunIds || rows.every((row) => row.childRunId))
            ? rows
            : undefined;
        return found;
      },
      { timeout: 30_000 },
    )
    .toBeTruthy();
  return found!;
}

async function awaitCanonicalActivity(
  page: Page,
  apiUrl: string,
  chatId: string,
  headers: Record<string, string>,
  count: number,
  statuses: readonly Activity['status'][],
) {
  let found: Activity[] | undefined;
  await expect
    .poll(
      async () => {
        const rows =
          (await assistant(page, apiUrl, chatId, headers))?.subagentActivity ??
          [];
        found =
          rows.length >= count &&
          rows.every((row) => statuses.includes(row.status))
            ? rows
            : undefined;
        return found;
      },
      { timeout: 90_000 },
    )
    .toBeTruthy();
  return found!;
}

async function childControl(op: 'release-prefix' | 'release', runId: string) {
  const worker = await containerId('ai-worker');
  const output = await docker([
    'exec',
    worker,
    'node',
    'backend/test/e2e/chat-worker-control.mjs',
    op,
    runId,
  ]);
  return JSON.parse(output) as {
    prefixBlocked?: boolean;
    released?: boolean;
  } | null;
}

async function releaseChild(runId: string) {
  await expect
    .poll(async () => {
      const status = await childControl('release-prefix', runId);
      return status && status.prefixBlocked === false ? true : undefined;
    })
    .toBe(true);
  await expect
    .poll(async () => (await childControl('release', runId))?.released)
    .toBe(true);
}

async function setup(marker: string, page: Page) {
  const stack = descriptor();
  const headers = await identity(page, stack.apiUrl);
  const chatId = await sendPrompt(page, stack.publicUrl, marker);
  return { stack, headers, chatId };
}

test('parallel children render progress, reconcile, and reload as expanded canonical briefs', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { stack, headers, chatId } = await setup(
    '[f12-subagents:parallel]',
    page,
  );
  const parentRunId = await activeParentRunId(
    page,
    stack.apiUrl,
    chatId,
    headers,
  );
  await expect(page.getByText('Started 2 subagents')).toBeVisible({
    timeout: 30_000,
  });
  const running = await awaitDelegationRows(
    parentRunId,
    2,
    ['queued', 'running'],
    true,
  );
  expect(running.map((row) => row.title).sort()).toEqual([
    'Compare liability caps',
    'Compare termination clauses',
  ]);
  for (const row of running) await releaseChild(row.childRunId!);

  await expect(
    page.getByText(/Delegated comparison complete/).first(),
  ).toBeVisible({
    timeout: 60_000,
  });
  await awaitCanonicalActivity(page, stack.apiUrl, chatId, headers, 2, [
    'completed',
  ]);
  await expect(page.getByText('2 subagents finished')).toBeVisible();

  await page.reload();
  await expect(page.getByText('2 subagents finished')).toBeVisible();
  const row = page.locator('[data-subagent-row]').first();
  await row.click();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText('Returned brief')).toBeVisible();
});

test('scoped refusal and the seventh-call limit remain typed while admitted siblings complete', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { stack, headers, chatId } = await setup(
    '[f12-subagents:scope-limit]',
    page,
  );
  await expect(page.locator('[data-subagent-activity]')).toBeVisible({
    timeout: 30_000,
  });
  await expect
    .poll(
      async () =>
        (await assistant(page, stack.apiUrl, chatId, headers))?.status,
      { timeout: 90_000 },
    )
    .toBe('completed');

  const final = await assistant(page, stack.apiUrl, chatId, headers);
  const rows = final?.subagentActivity ?? [];
  expect(rows.length).toBeGreaterThanOrEqual(6);
  expect(rows.some((row) => row.status === 'completed')).toBe(true);
  expect(
    rows.some(
      (row) =>
        row.status === 'refused' && row.title === 'Review unavailable document',
    ),
  ).toBe(true);
  await expect(
    page.getByText(/Review unavailable document · Quick · couldn’t finish/),
  ).toBeVisible();
  const results = (final?.operations ?? [])
    .filter((operation) => operation.toolName === 'delegate_subagent')
    .map((operation) => operation.output);
  expect(results).toContainEqual(
    expect.objectContaining({ refused: 'subagent_scope' }),
  );
  expect(results).toContainEqual(
    expect.objectContaining({ refused: 'subagent_limit', maxPerRun: 6 }),
  );
});

test('a budget-limited child becomes an honest partial and the parent completes', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { stack, headers, chatId } = await setup(
    '[f12-subagents:budget]',
    page,
  );
  await expect(page.locator('[data-subagent-activity]')).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    page.getByText(/Delegated comparison complete/).first(),
  ).toBeVisible({
    timeout: 90_000,
  });
  const rows = await awaitCanonicalActivity(
    page,
    stack.apiUrl,
    chatId,
    headers,
    1,
    ['incomplete'],
  );
  expect(rows[0]?.stepCount).toBeGreaterThan(0);
  await expect(page.getByText('1 subagent stopped at its limit')).toBeVisible();
  await page.locator('[data-subagent-row]').first().click();
  await expect(page.getByText(/partial brief/i)).toBeVisible();
});

test('stopping the parent cancels its child and the stopped state survives reload', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { stack, headers, chatId } = await setup(
    '[f12-subagents:cancel]',
    page,
  );
  const parentRunId = await activeParentRunId(
    page,
    stack.apiUrl,
    chatId,
    headers,
  );
  await expect(
    page.getByText(/Compare termination clauses · Standard/),
  ).toBeVisible({ timeout: 30_000 });
  await awaitDelegationRows(parentRunId, 1, ['queued', 'running'], true);

  const cancelResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `/api/runs/${parentRunId}/cancel`,
    { timeout: 15_000 },
  );
  await page.getByRole('button', { name: 'Stop generating' }).click();
  expect((await cancelResponse).ok()).toBe(true);
  await expect
    .poll(
      async () => {
        const final = await assistant(page, stack.apiUrl, chatId, headers);
        return [final?.status, final?.subagentActivity?.[0]?.status];
      },
      { timeout: 60_000 },
    )
    .toEqual(['cancelled', 'cancelled']);
  await expect(page.getByText('1 subagent stopped')).toBeVisible();
  await expect(page.getByText('You stopped this response.')).toBeVisible();
  await page.reload();
  await expect(page.getByText('1 subagent stopped')).toBeVisible();
  await expect(
    page.getByText(/Compare termination clauses · Standard · stopped/),
  ).toBeVisible();
});
