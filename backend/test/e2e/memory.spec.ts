// F9 task 9 — browser E2E over the real compose stack: Settings → Memory
// CRUD, persistence, exact-count clear-all, toggle state and cross-org
// isolation; the matter memory owner/editor/viewer/walled/non-member matrix;
// and the end-to-end propose_memory loop — scripted model proposal, real
// approval panel, real transactional write on approve, injection into a later
// turn, and the reject path leaving memory unchanged. Only the model is
// scripted (chat-worker-main.mjs `[f9-memory:*]` markers); memory REST,
// approval execution, injection and every UI surface are production code.
// Waits are terminal-state polls or visible-state expectations only — no
// sleeps — and every prompt/memory token is unique per run so the scripted
// gateway's per-prompt generation counter can never collide.
import { randomUUID } from 'node:crypto';
import {
  expect,
  test,
  type Page,
  type PlaywrightWorkerArgs,
} from '@playwright/test';
import { containerId, descriptor, docker } from './runtime-support.js';
import { authenticateApi, waitForHydration } from './identity-support.js';

const stack = () => descriptor();
const password = 'F9-memory-42!';

type Headers = Record<string, string>;

type MemoryItem = {
  id: string;
  scope: 'user' | 'project';
  content: string;
  source: 'manual' | 'ai_proposed';
  sourceChatId: string | null;
};

type MemoryState = {
  enabled: boolean;
  items: MemoryItem[];
  count: number;
  limit: number;
  canEdit?: boolean;
};

type OperationSnapshot = {
  operationId: string;
  kind: 'approval' | 'question';
  status: string;
  toolName: string;
  input?: Record<string, unknown>;
  output?: unknown;
};

type ChatTree = {
  title: string;
  messages: Array<{
    id: string;
    role: 'user' | 'assistant';
    runId?: string;
    text: string;
    status?: string;
    operations?: OperationSnapshot[];
  }>;
};

async function api(
  page: Page,
  path: string,
  options: { method?: string; data?: unknown; expected?: number } = {},
) {
  const response = await page.request.fetch(`${stack().apiUrl}${path}`, {
    method: options.method ?? (options.data === undefined ? 'GET' : 'POST'),
    headers: { origin: stack().frontendUrl },
    ...(options.data === undefined ? {} : { data: options.data }),
  });
  expect(response.status()).toBe(options.expected ?? 200);
  return response;
}

/** Signs up, verifies, signs in and completes onboarding — the page context
 * ends authenticated as the fresh identity. */
async function onboardedIdentity(
  page: Page,
  email: string,
  name = 'F9 Memory',
): Promise<Headers> {
  const headers = await authenticateApi(page.request, {
    name,
    email,
    password,
  });
  expect(
    (
      await page.request.post(
        `${stack().apiUrl}/api/identity/onboarding/complete`,
        { headers, data: {} },
      )
    ).status(),
  ).toBe(204);
  return headers;
}

/** Signs an already-registered identity back in through the page context. */
async function signIn(page: Page, email: string) {
  const response = await page.request.post(
    `${stack().apiUrl}/api/auth/sign-in/email`,
    {
      headers: { origin: stack().frontendUrl },
      data: { email, password },
    },
  );
  expect(response.status()).toBe(200);
  const body = (await response.json()) as { user?: { id?: string } };
  expect(body.user?.id).toBeTruthy();
  return body.user!.id!;
}

async function createOrg(page: Page, name: string) {
  const response = await api(page, '/api/organizations', {
    data: {
      name,
      slug: `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${randomUUID().slice(0, 8)}`,
    },
    expected: 201,
  });
  return ((await response.json()) as { id: string }).id;
}

async function activateOrg(page: Page, orgId: string) {
  await api(page, '/api/organizations/active', {
    data: { organizationId: orgId },
  });
}

async function createMatter(page: Page, name: string) {
  const response = await api(page, '/api/projects', {
    data: { name },
    expected: 201,
  });
  return ((await response.json()) as { id: string }).id;
}

async function personalMemoryState(page: Page): Promise<MemoryState> {
  return (await (
    await api(page, '/api/memory/personal')
  ).json()) as MemoryState;
}

async function matterMemoryState(
  page: Page,
  projectId: string,
  expected = 200,
): Promise<MemoryState | undefined> {
  const response = await page.request.fetch(
    `${stack().apiUrl}/api/projects/${projectId}/memory`,
    { headers: { origin: stack().frontendUrl } },
  );
  expect(response.status()).toBe(expected);
  return expected === 200
    ? ((await response.json()) as MemoryState)
    : undefined;
}

/**
 * Invites one member into the org and has them accept through their own
 * request context, mirroring the adilWorld flow. Returns the member's user id
 * and email for later sign-ins; their onboarding is complete.
 */
async function inviteMember(
  page: Page,
  playwright: PlaywrightWorkerArgs['playwright'],
  orgId: string,
  member: { name: string; email: string },
): Promise<{ userId: string; email: string }> {
  const invitation = await api(
    page,
    `/api/organizations/${orgId}/invitations`,
    { data: { email: member.email, role: 'member' }, expected: 201 },
  );
  const { id: invitationId } = (await invitation.json()) as { id: string };
  const recipient = await playwright.request.newContext();
  try {
    const memberHeaders = await authenticateApi(recipient, {
      name: member.name,
      email: member.email,
      password,
    });
    expect(
      (
        await recipient.post(
          `${stack().apiUrl}/api/invitations/${invitationId}/accept`,
          { headers: memberHeaders, data: {} },
        )
      ).status(),
    ).toBe(200);
    expect(
      (
        await recipient.post(
          `${stack().apiUrl}/api/identity/onboarding/complete`,
          { headers: memberHeaders, data: {} },
        )
      ).status(),
    ).toBe(204);
    const identity = await recipient.get(`${stack().apiUrl}/api/identity`, {
      headers: memberHeaders,
    });
    expect(identity.status()).toBe(200);
    const { user } = (await identity.json()) as { user: { id: string } };
    return { userId: user.id, email: member.email };
  } finally {
    await recipient.dispose();
  }
}

async function treeOf(
  page: Page,
  chatId: string,
): Promise<ChatTree | undefined> {
  const response = await page.request.get(
    `${stack().apiUrl}/api/chats/${chatId}`,
    { headers: { origin: stack().frontendUrl } },
  );
  if (!response.ok()) return undefined;
  return (await response.json()) as ChatTree;
}

function latestAssistant(tree: ChatTree) {
  return tree.messages.filter((message) => message.role === 'assistant').at(-1);
}

/** Polls the canonical tree until the latest assistant run reaches a status —
 * the terminal-state wait every chat assertion builds on. */
async function awaitLatestAssistantStatus(
  page: Page,
  chatId: string,
  statuses: readonly string[],
  timeout = 90_000,
): Promise<NonNullable<ReturnType<typeof latestAssistant>>> {
  let message: ReturnType<typeof latestAssistant>;
  await expect
    .poll(
      async () => {
        const tree = await treeOf(page, chatId);
        message = tree && latestAssistant(tree);
        return message && statuses.includes(message.status ?? '')
          ? message
          : undefined;
      },
      { timeout },
    )
    .toBeTruthy();
  return message!;
}

/** Polls the canonical tree until the latest assistant carries an awaiting op. */
async function awaitPausedOperation(
  page: Page,
  chatId: string,
): Promise<{ runId: string; operation: OperationSnapshot }> {
  let found: { runId: string; operation: OperationSnapshot } | undefined;
  await expect
    .poll(
      async () => {
        const tree = await treeOf(page, chatId);
        const assistant = tree && latestAssistant(tree);
        const operation = assistant?.operations?.find(
          (entry) => entry.status === 'awaiting_approval',
        );
        found =
          assistant?.runId && operation
            ? { runId: assistant.runId, operation }
            : undefined;
        return found;
      },
      { timeout: 30_000 },
    )
    .toBeTruthy();
  return found!;
}

/** Drives the real §7 job handler the BullMQ scheduler runs every 60 s. */
async function workerSweep(runId: string) {
  const worker = await containerId('ai-worker');
  const output = await docker([
    'exec',
    worker,
    'node',
    'backend/test/e2e/chat-worker-control.mjs',
    'sweep',
    runId,
  ]);
  return JSON.parse(output) as { swept?: boolean } | null;
}

/** Tenant-aware psql, mirroring the brand-visual/chat-tools spec pattern. */
async function psqlInTenant(
  orgId: string,
  userId: string,
  sql: string,
): Promise<string> {
  const postgresId = await containerId('postgres');
  return docker([
    'exec',
    postgresId,
    'sh',
    '-c',
    'export PGPASSWORD="$POSTGRES_PASSWORD"; exec psql "$@"',
    'psql',
    '-U',
    'postgres',
    '-d',
    'lexon',
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `BEGIN; SET LOCAL ROLE lexon_migrator; SELECT set_config('app.org_id','${orgId}',true),set_config('app.user_id','${userId}',true); ${sql} COMMIT;`,
  ]);
}

async function identityIds(
  page: Page,
): Promise<{ orgId: string; userId: string }> {
  const response = await page.request.get(`${stack().apiUrl}/api/identity`, {
    headers: { origin: stack().frontendUrl },
  });
  expect(response.status()).toBe(200);
  const identity = (await response.json()) as {
    user: { id: string };
    organization: { id: string };
  };
  return { orgId: identity.organization.id, userId: identity.user.id };
}

/** Sends a prompt through the real workspace composer and lands on the chat. */
async function sendFromWorkspace(page: Page, text: string): Promise<string> {
  await page.goto(`${stack().frontendUrl}/workspace`);
  const composer = page.getByRole('textbox', { name: 'Message input' });
  await expect(composer).toBeVisible();
  await composer.fill(text);
  await composer.press('Enter');
  await expect(page).toHaveURL(/\/chats\/[0-9a-f-]{36}$/i);
  return new URL(page.url()).pathname.split('/').at(-1)!;
}

/** Sends a prompt through the real matter-page composer and lands on the chat. */
async function sendFromMatter(
  page: Page,
  projectId: string,
  text: string,
): Promise<string> {
  await page.goto(`${stack().frontendUrl}/matters/${projectId}`);
  const composer = page.getByRole('textbox', {
    name: 'Start a chat in this matter',
  });
  await expect(composer).toBeVisible();
  await waitForHydration(composer);
  await composer.fill(text);
  await composer.press('Enter');
  await expect(page).toHaveURL(/\/chats\/[0-9a-f-]{36}$/i, { timeout: 20_000 });
  return new URL(page.url()).pathname.split('/').at(-1)!;
}

/** Opens Settings → Memory in the active organization. */
async function gotoMemorySettings(page: Page) {
  await page.goto(`${stack().frontendUrl}/workspace?settings=memory`);
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-memory-settings]')).toBeVisible();
  return dialog;
}

/** Adds one item through the settings memory UI. */
async function addSettingsMemory(page: Page, content: string) {
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  // The empty state and the populated header both carry an Add memory button;
  // the visible one depends on the current count.
  const addButton = dialog.getByRole('button', { name: 'Add memory' }).first();
  await waitForHydration(addButton);
  await addButton.click();
  const form = dialog.locator('[data-memory-add-form]');
  await expect(form).toBeVisible();
  await form.getByRole('textbox').fill(content);
  await form.getByRole('button', { name: 'Add memory' }).click();
  await expect(
    dialog.locator('[data-memory-item]').filter({ hasText: content }),
  ).toBeVisible();
}

test('settings memory CRUD persists across reload, clears with exact count, toggles off, and stays isolated per organization', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await onboardedIdentity(page, `f9-settings-${randomUUID()}@example.test`);
  const orgA = await createOrg(page, 'Memory Org A');
  await activateOrg(page, orgA);
  const orgB = await createOrg(page, 'Memory Org B');

  const dialog = await gotoMemorySettings(page);
  // Empty state first (r23 settings-memory-empty).
  await expect(dialog.getByText('No personal memories yet')).toBeVisible();
  await expect(dialog.locator('[data-memory-enabled]')).toHaveAttribute(
    'data-memory-enabled',
    'true',
  );

  // Add → appears in the list with the manual provenance label.
  const first = `Citation format preference alpha ${randomUUID().slice(0, 8)}`;
  await addSettingsMemory(page, first);
  await expect(
    dialog
      .locator('[data-memory-item]')
      .filter({ hasText: first })
      .locator('[data-memory-provenance]'),
  ).toHaveText('Added by you');

  // Persistence across reload.
  await page.reload();
  const reloaded = page.getByRole('dialog', { name: 'Settings' });
  await expect(
    reloaded.locator('[data-memory-item]').filter({ hasText: first }),
  ).toBeVisible();

  // Edit inline → the new text replaces the old.
  const updated = `${first} — revised`;
  const row = reloaded.locator('[data-memory-item]').filter({ hasText: first });
  await row.getByRole('button', { name: 'Edit memory' }).click();
  const editForm = reloaded.locator('[data-memory-edit-form]');
  await expect(editForm).toBeVisible();
  await editForm.getByRole('textbox').fill(updated);
  await editForm.getByRole('button', { name: 'Save memory' }).click();
  await expect(
    reloaded.locator('[data-memory-item]').filter({ hasText: updated }),
  ).toBeVisible();

  // A second item, then single delete — count pill tracks both mutations.
  const second = `Drafting tone preference beta ${randomUUID().slice(0, 8)}`;
  await addSettingsMemory(page, second);
  await expect(reloaded.locator('[data-memory-item]')).toHaveCount(2);
  await reloaded
    .locator('[data-memory-item]')
    .filter({ hasText: second })
    .getByRole('button', { name: 'Delete memory' })
    .click();
  await expect(
    reloaded.locator('[data-memory-item]').filter({ hasText: second }),
  ).toHaveCount(0);
  await expect(reloaded.locator('[data-memory-item]')).toHaveCount(1);

  // Clear all behind the AlertDialog naming the exact count — the dialog
  // copy and the destructive action both carry it. A third item is added
  // first so the count is plural.
  await addSettingsMemory(page, second);
  await expect(reloaded.locator('[data-memory-item]')).toHaveCount(2);
  await reloaded.getByRole('button', { name: 'Clear all' }).click();
  const confirm = page.locator('[data-memory-clear-confirm]');
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText(
    'This permanently deletes all 2 personal memories.',
  );
  await confirm.getByRole('button', { name: 'Clear 2 memories' }).click();
  await expect(reloaded.getByText('No personal memories yet')).toBeVisible();
  await expect(reloaded.locator('[data-memory-item]')).toHaveCount(0);
  expect((await personalMemoryState(page)).count).toBe(0);

  // Toggle off → the disabled copy appears and the scope row flips — items
  // stay visible and manageable, exactly per the brief.
  await addSettingsMemory(page, first);
  const toggle = reloaded.getByRole('switch', {
    name: 'Use personal memory',
  });
  await waitForHydration(toggle);
  await toggle.click();
  await expect(reloaded.locator('[data-memory-enabled]')).toHaveAttribute(
    'data-memory-enabled',
    'false',
  );
  await expect(reloaded.locator('[data-memory-disabled-copy]')).toContainText(
    'Personal memory is off.',
  );
  await expect(
    reloaded.locator('[data-memory-item]').filter({ hasText: first }),
  ).toBeVisible();
  expect((await personalMemoryState(page)).enabled).toBe(false);
  await toggle.click();
  await expect(reloaded.locator('[data-memory-enabled]')).toHaveAttribute(
    'data-memory-enabled',
    'true',
  );

  // Cross-org isolation: the same user's other organization shows none of
  // this org's memory, and switching back restores it unchanged.
  await activateOrg(page, orgB);
  const dialogB = await gotoMemorySettings(page);
  await expect(dialogB.getByText('No personal memories yet')).toBeVisible();
  await expect(
    dialogB.locator('[data-memory-item]').filter({ hasText: first }),
  ).toHaveCount(0);
  expect((await personalMemoryState(page)).count).toBe(0);
  await activateOrg(page, orgA);
  const dialogA = await gotoMemorySettings(page);
  await expect(
    dialogA.locator('[data-memory-item]').filter({ hasText: first }),
  ).toBeVisible();
});

test('matter memory follows the role matrix — owner and editor write, viewer reads, walled and non-member get the uniform 404', async ({
  page,
  playwright,
}) => {
  test.setTimeout(420_000);
  const tag = randomUUID().slice(0, 8);
  await onboardedIdentity(
    page,
    `f9-matrix-owner-${tag}@example.test`,
    'Matrix Owner',
  );
  const orgId = await createOrg(page, `Matrix Org ${tag}`);
  await activateOrg(page, orgId);
  const editor = await inviteMember(page, playwright, orgId, {
    name: 'Matrix Editor',
    email: `f9-matrix-editor-${tag}@example.test`,
  });
  const viewer = await inviteMember(page, playwright, orgId, {
    name: 'Matrix Viewer',
    email: `f9-matrix-viewer-${tag}@example.test`,
  });
  const walled = await inviteMember(page, playwright, orgId, {
    name: 'Matrix Walled',
    email: `f9-matrix-walled-${tag}@example.test`,
  });
  const nonmember = await inviteMember(page, playwright, orgId, {
    name: 'Matrix Nonmember',
    email: `f9-matrix-nonmember-${tag}@example.test`,
  });

  const matterId = await createMatter(page, `Memory matrix matter ${tag}`);
  for (const member of [
    { userId: editor.userId, role: 'editor' },
    { userId: viewer.userId, role: 'viewer' },
    { userId: walled.userId, role: 'viewer' },
  ]) {
    await api(page, `/api/projects/${matterId}/members`, {
      data: member,
      expected: 201,
    });
  }
  // The ethical wall: org-owner deny against the walled member — afterwards
  // the matter must not exist for them anywhere.
  await api(page, `/api/org/projects/${matterId}/denies`, {
    data: { userId: walled.userId },
    expected: 201,
  });

  // Owner writes through the real matter-page memory card.
  await page.goto(`${stack().frontendUrl}/matters/${matterId}`);
  const card = page.locator('[data-matter-memory-card]');
  await expect(card).toBeVisible();
  await expect(card.getByText('No matter memories yet')).toBeVisible();
  await expect(
    card.getByRole('switch', { name: 'Use matter memory' }),
  ).toBeVisible();
  const ownerItem = `Warranty chain fact owner ${tag}`;
  const addEmpty = card.getByRole('button', { name: 'Add memory' }).first();
  await waitForHydration(addEmpty);
  await addEmpty.click();
  const addArea = card.getByRole('textbox');
  await addArea.fill(ownerItem);
  await card.getByRole('button', { name: 'Add memory' }).last().click();
  await expect(
    card.locator('[data-memory-item]').filter({ hasText: ownerItem }),
  ).toBeVisible();
  await expect(
    card
      .locator('[data-memory-item]')
      .filter({ hasText: ownerItem })
      .getByRole('button', { name: 'Edit memory' }),
  ).toBeVisible();

  // Editor: full controls — and can add items of their own.
  await signIn(page, editor.email);
  await activateOrg(page, orgId);
  await page.goto(`${stack().frontendUrl}/matters/${matterId}`);
  const editorCard = page.locator('[data-matter-memory-card]');
  await expect(
    editorCard.locator('[data-memory-item]').filter({ hasText: ownerItem }),
  ).toBeVisible();
  await expect(
    editorCard.getByRole('switch', { name: 'Use matter memory' }),
  ).toBeVisible();
  const editorItem = `Filing deadline fact editor ${tag}`;
  const editorAdd = editorCard
    .getByRole('button', { name: 'Add memory' })
    .first();
  await waitForHydration(editorAdd);
  await editorAdd.click();
  await editorCard.getByRole('textbox').fill(editorItem);
  await editorCard.getByRole('button', { name: 'Add memory' }).last().click();
  await expect(
    editorCard.locator('[data-memory-item]').filter({ hasText: editorItem }),
  ).toBeVisible();

  // Viewer: the items are readable but every control is absent — an On/Off
  // badge replaces the switch, per the r23 read-only card.
  await signIn(page, viewer.email);
  await activateOrg(page, orgId);
  await page.goto(`${stack().frontendUrl}/matters/${matterId}`);
  const viewerCard = page.locator('[data-matter-memory-card]');
  await expect(
    viewerCard.locator('[data-memory-item]').filter({ hasText: ownerItem }),
  ).toBeVisible();
  await expect(
    viewerCard.locator('[data-memory-item]').filter({ hasText: editorItem }),
  ).toBeVisible();
  await expect(
    viewerCard.getByRole('switch', { name: 'Use matter memory' }),
  ).toHaveCount(0);
  await expect(
    viewerCard.getByRole('button', { name: 'Edit memory' }),
  ).toHaveCount(0);
  await expect(
    viewerCard.getByRole('button', { name: 'Delete memory' }),
  ).toHaveCount(0);
  await expect(
    viewerCard.getByRole('button', { name: 'Add memory' }),
  ).toHaveCount(0);
  await expect(
    viewerCard.getByText('Only owners and editors can change matter memory.'),
  ).toBeVisible();
  // The API enforces what the chrome hides: viewer writes are 403.
  await api(page, `/api/projects/${matterId}/memory/items`, {
    data: { content: 'Viewer write attempt' },
    expected: 403,
  });
  const viewerState = await matterMemoryState(page, matterId);
  expect(viewerState?.canEdit).toBe(false);

  // Walled: the matter page collapses to the uniform not-found and the
  // memory API answers the identical 404 — never a count or a 403 leak.
  await signIn(page, walled.email);
  await activateOrg(page, orgId);
  await page.goto(`${stack().frontendUrl}/matters/${matterId}`);
  await expect(page.getByText('Page not found')).toBeVisible();
  await expect(page.locator('[data-matter-memory-card]')).toHaveCount(0);
  await matterMemoryState(page, matterId, 404);
  await api(page, `/api/projects/${matterId}/memory/items`, {
    data: { content: 'Walled write attempt' },
    expected: 404,
  });

  // Non-member: never added to the matter — the same uniform 404.
  await signIn(page, nonmember.email);
  await activateOrg(page, orgId);
  await page.goto(`${stack().frontendUrl}/matters/${matterId}`);
  await expect(page.getByText('Page not found')).toBeVisible();
  await matterMemoryState(page, matterId, 404);
});

test('a propose_memory approval saves through the panel, is recalled in a later turn, stops when toggled off, and rejection writes nothing', async ({
  page,
}) => {
  test.setTimeout(420_000);
  await onboardedIdentity(page, `f9-propose-${randomUUID()}@example.test`);

  // Approve path: the scripted model proposes on the first generation; the
  // pause, the panel, the decision and the transactional write are all real.
  const tokenA = `mem-${randomUUID().slice(0, 8)}`;
  const contentA = `Prefers concise answers with citation token ${tokenA}`;
  const chatId = await sendFromWorkspace(
    page,
    `[f9-memory:propose-user] ${contentA}`,
  );
  const dock = page.locator('[data-slot="operation-dock"]');
  await expect(
    page.getByRole('status', { name: 'Approval needed' }),
  ).toBeVisible();
  await expect(
    dock.getByRole('heading', { name: 'Lexon wants to save a memory' }),
  ).toBeVisible();
  await expect(dock.locator('[data-memory-scope]')).toContainText(
    'Personal memory',
  );
  await expect(dock.locator('[data-memory-proposed]')).toHaveText(contentA);
  await expect(dock.locator('[data-memory-reason]')).toBeVisible();

  const { operation } = await awaitPausedOperation(page, chatId);
  expect(operation.toolName).toBe('propose_memory');
  expect(operation.input).toMatchObject({
    scope: 'user',
    operation: 'add',
    content: contentA,
    display: { scopeLabel: 'Personal memory' },
  });

  await dock.getByRole('button', { name: /Approve/ }).click();
  await expect(dock).toHaveCount(0);
  const record = page.locator('[data-slot="decision-record"]');
  await expect(record).toHaveCount(1);
  await expect(record).toContainText('Saved to memory');

  const settled = await awaitLatestAssistantStatus(page, chatId, ['completed']);
  expect(settled.operations?.[0]?.status).toBe('completed');
  expect(settled.operations?.[0]?.output).toMatchObject({
    saved: true,
    scope: 'user',
    operation: 'add',
  });

  // The approved item is visible in Settings → Memory with the chat
  // provenance label.
  const dialog = await gotoMemorySettings(page);
  const approvedRow = dialog
    .locator('[data-memory-item]')
    .filter({ hasText: contentA });
  await expect(approvedRow).toBeVisible();
  await expect(approvedRow.locator('[data-memory-provenance]')).toHaveText(
    'Approved from chat',
  );

  // Recall: a fresh private chat asks the scripted model whether the token
  // reached its injected context — the answer is the observable artifact of
  // memory injection.
  const recallChat = await sendFromWorkspace(
    page,
    `[f9-memory:recall] ${tokenA}`,
  );
  const recalled = await awaitLatestAssistantStatus(page, recallChat, [
    'completed',
  ]);
  expect(recalled.text).toContain(`memory-scan ${tokenA}: present`);

  // Toggle off through the real API (the settings toggle itself is covered
  // in the CRUD spec) — injection stops immediately.
  await api(page, '/api/memory/personal/settings', {
    method: 'PATCH',
    data: { enabled: false },
  });
  const offChat = await sendFromWorkspace(
    page,
    `[f9-memory:recall] ${tokenA} off`,
  );
  const offSettled = await awaitLatestAssistantStatus(page, offChat, [
    'completed',
  ]);
  expect(offSettled.text).toContain(`memory-scan ${tokenA}: absent`);
  await api(page, '/api/memory/personal/settings', {
    method: 'PATCH',
    data: { enabled: true },
  });

  // Reject path: nothing is written, the decision record reads correctly,
  // and the stored operation carries the rejection.
  const tokenB = `mem-${randomUUID().slice(0, 8)}`;
  const contentB = `Prefers Latin citations with token ${tokenB}`;
  const rejectChat = await sendFromWorkspace(
    page,
    `[f9-memory:propose-user] ${contentB}`,
  );
  await expect(
    page.getByRole('status', { name: 'Approval needed' }),
  ).toBeVisible();
  await awaitPausedOperation(page, rejectChat);
  const rejectDock = page.locator('[data-slot="operation-dock"]');
  await rejectDock.getByRole('button', { name: /Reject/ }).click();
  await expect(rejectDock).toHaveCount(0);
  const rejectRecord = page.locator('[data-slot="decision-record"]');
  await expect(rejectRecord).toHaveCount(1);
  await expect(rejectRecord).toContainText('You rejected the memory');
  const rejected = await awaitLatestAssistantStatus(page, rejectChat, [
    'completed',
  ]);
  expect(rejected.operations?.[0]?.status).toBe('rejected');
  const state = await personalMemoryState(page);
  expect(state.count).toBe(1);
  expect(state.items.some((item) => item.content.includes(tokenB))).toBe(false);
});

test('matter memory proposals approve and update through the panel and are recalled in later matter chats', async ({
  page,
}) => {
  test.setTimeout(420_000);
  const tag = randomUUID().slice(0, 8);
  await onboardedIdentity(
    page,
    `f9-matter-propose-${tag}@example.test`,
    'Matter Proposer',
  );
  const orgId = await createOrg(page, `Propose Org ${tag}`);
  await activateOrg(page, orgId);
  const matterName = `Propose memory matter ${tag}`;
  const matterId = await createMatter(page, matterName);

  // A seeded manual item — the update proposal's target.
  const seedContent = `Exposure analysis splits liability and evidence ${tag}`;
  const seeded = await api(page, `/api/projects/${matterId}/memory/items`, {
    data: { content: seedContent },
    expected: 201,
  });
  const seedItem = (await seeded.json()) as MemoryItem;

  // Add path inside a matter chat: the scope label names the matter.
  const tokenC = `mem-${randomUUID().slice(0, 8)}`;
  const contentC = `Client wants recovery tracked separately ${tokenC}`;
  const chatId = await sendFromMatter(
    page,
    matterId,
    `[f9-memory:propose-project] ${contentC}`,
  );
  const dock = page.locator('[data-slot="operation-dock"]');
  await expect(
    page.getByRole('status', { name: 'Approval needed' }),
  ).toBeVisible();
  await expect(
    dock.getByRole('heading', { name: 'Lexon wants to save a memory' }),
  ).toBeVisible();
  await expect(dock.locator('[data-memory-scope]')).toContainText(
    `Matter memory: ${matterName}`,
  );
  await expect(dock.locator('[data-memory-proposed]')).toHaveText(contentC);

  const { operation } = await awaitPausedOperation(page, chatId);
  expect(operation.input).toMatchObject({
    scope: 'project',
    operation: 'add',
    projectId: matterId,
    display: { scopeLabel: `Matter memory: ${matterName}` },
  });
  await dock.getByRole('button', { name: /Approve/ }).click();
  const record = page.locator('[data-slot="decision-record"]');
  await expect(record).toContainText('Saved to memory');
  const settled = await awaitLatestAssistantStatus(page, chatId, ['completed']);
  expect(settled.operations?.[0]?.output).toMatchObject({
    saved: true,
    scope: 'project',
    operation: 'add',
  });

  // Visible on the matter memory card with chat provenance.
  await page.goto(`${stack().frontendUrl}/matters/${matterId}`);
  const card = page.locator('[data-matter-memory-card]');
  const approvedRow = card
    .locator('[data-memory-item]')
    .filter({ hasText: contentC });
  await expect(approvedRow).toBeVisible();
  await expect(approvedRow.locator('[data-memory-provenance]')).toHaveText(
    'Approved from chat',
  );

  // Recalled in a fresh matter chat — the token reaches the model inside
  // the injected matter-memory context.
  const recallChat = await sendFromMatter(
    page,
    matterId,
    `[f9-memory:recall] ${tokenC}`,
  );
  const recalled = await awaitLatestAssistantStatus(page, recallChat, [
    'completed',
  ]);
  expect(recalled.text).toContain(`memory-scan ${tokenC}: present`);

  // Update path: the panel strikes the seeded content and shows the
  // replacement; approving writes the new content over the same item.
  const tokenD = `mem-${randomUUID().slice(0, 8)}`;
  const replacement = `Exposure analysis splits liability, evidence, recovery ${tokenD}`;
  const updateChat = await sendFromMatter(
    page,
    matterId,
    `[f9-memory:propose-update:${seedItem.id}] ${replacement}`,
  );
  const updateDock = page.locator('[data-slot="operation-dock"]');
  await expect(
    updateDock.getByRole('heading', { name: 'Lexon wants to update a memory' }),
  ).toBeVisible();
  // The struck previous text is exactly the seeded content.
  await expect(updateDock.locator('[data-memory-previous]')).toHaveText(
    seedContent,
  );
  await expect(updateDock.locator('[data-memory-proposed]')).toHaveText(
    replacement,
  );
  const { operation: updateOperation } = await awaitPausedOperation(
    page,
    updateChat,
  );
  expect(updateOperation.input).toMatchObject({
    scope: 'project',
    operation: 'update',
    targetItemId: seedItem.id,
    display: {
      scopeLabel: `Matter memory: ${matterName}`,
      previousContent: seedContent,
    },
  });
  await updateDock.getByRole('button', { name: /Approve/ }).click();
  await expect(
    page.locator('[data-slot="decision-record"]').first(),
  ).toContainText('Saved to memory');
  const updateSettled = await awaitLatestAssistantStatus(page, updateChat, [
    'completed',
  ]);
  expect(updateSettled.operations?.[0]?.output).toMatchObject({
    saved: true,
    scope: 'project',
    operation: 'update',
  });

  // The card shows the replacement on the same item — the seed text is gone
  // — and the updated content is what later runs inject.
  await page.goto(`${stack().frontendUrl}/matters/${matterId}`);
  await expect(
    card.locator('[data-memory-item]').filter({ hasText: replacement }),
  ).toBeVisible();
  await expect(
    card.locator('[data-memory-item]').filter({ hasText: seedContent }),
  ).toHaveCount(0);
  const updateRecall = await sendFromMatter(
    page,
    matterId,
    `[f9-memory:recall] ${tokenD}`,
  );
  const updateRecalled = await awaitLatestAssistantStatus(page, updateRecall, [
    'completed',
  ]);
  expect(updateRecalled.text).toContain(`memory-scan ${tokenD}: present`);
});

test('a memory proposal left undecided expires through the real sweep, shows the expiry record, and writes nothing', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await onboardedIdentity(page, `f9-expiry-${randomUUID()}@example.test`);

  const tokenE = `mem-${randomUUID().slice(0, 8)}`;
  const contentE = `Prefers numbered clauses with token ${tokenE}`;
  const chatId = await sendFromWorkspace(
    page,
    `[f9-memory:propose-user] ${contentE}`,
  );
  const dock = page.locator('[data-slot="operation-dock"]');
  await expect(
    page.getByRole('status', { name: 'Approval needed' }),
  ).toBeVisible();
  const { runId, operation } = await awaitPausedOperation(page, chatId);
  expect(operation.toolName).toBe('propose_memory');

  // Expiry is driven through the real OperationExpirySweep.sweep() via the
  // worker's control socket after a test-side expires_at backdate — the same
  // pattern chat-tools.spec.ts establishes — so the spec never waits on the
  // 24 h deadline or the 60 s scheduler cadence. The settle transaction, the
  // memory.proposal_expired.v1 audit and the resume are all production code.
  const { orgId, userId } = await identityIds(page);
  const backdated = await psqlInTenant(
    orgId,
    userId,
    `UPDATE app.ai_operations SET expires_at = clock_timestamp() - interval '1 minute' WHERE org_id='${orgId}' AND id='${operation.operationId}' AND status='awaiting_approval';`,
  );
  expect(backdated).toContain('UPDATE 1');
  expect(await workerSweep(runId)).toEqual({ swept: true });

  const settled = await awaitLatestAssistantStatus(page, chatId, ['completed']);
  expect(settled.operations?.[0]?.status).toBe('expired');

  // The dock clears and the stored decision record carries the exact expiry
  // copy — nothing was ever written to memory.
  await expect(dock).toHaveCount(0);
  const record = page.locator('[data-slot="decision-record"]');
  await expect(record).toHaveCount(1);
  await expect(record).toContainText('Memory proposal expired after 24 hours');
  expect((await personalMemoryState(page)).count).toBe(0);

  // A later turn proves the injection never happened: the token is absent
  // from the model's system context.
  const recallChat = await sendFromWorkspace(
    page,
    `[f9-memory:recall] ${tokenE}`,
  );
  const recalled = await awaitLatestAssistantStatus(page, recallChat, [
    'completed',
  ]);
  expect(recalled.text).toContain(`memory-scan ${tokenE}: absent`);
});
