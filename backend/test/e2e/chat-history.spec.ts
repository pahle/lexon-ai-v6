import { mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { authenticateApi } from './identity-support.js';
import { descriptor } from './runtime-support.js';

test('Chats history supports submit search, inline rename, permanent delete and in-shell not-found', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const stack = descriptor();
  const headers = await authenticateApi(page.request, {
    name: 'Ayu Wardani',
    email: `ayu-${randomUUID()}@example.test`,
  });
  const onboarded = await page.request.post(
    `${stack.apiUrl}/api/identity/onboarding/complete`,
    {
      headers,
      data: {},
    },
  );
  expect(onboarded.status()).toBe(204);

  const chatId = randomUUID();
  const created = await page.request.post(`${stack.apiUrl}/api/chats`, {
    headers,
    data: {
      chatId,
      userMessageId: randomUUID(),
      requestId: randomUUID(),
      text: 'Bagaimana upaya hukum atas wanprestasi dalam perjanjian jual beli?',
      effort: 'high',
    },
  });
  expect(created.status()).toBe(201);
  const secondChatId = randomUUID();
  const secondCreated = await page.request.post(`${stack.apiUrl}/api/chats`, {
    headers,
    data: {
      chatId: secondChatId,
      userMessageId: randomUUID(),
      requestId: randomUUID(),
      text: 'Bagaimana upaya hukum atas wanprestasi dalam perjanjian jual beli? Second matter.',
      effort: 'high',
    },
  });
  expect(secondCreated.status()).toBe(201);

  const searchRequests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/chats/search')
      searchRequests.push(request.method());
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${stack.publicUrl}/chats`);
  await expect(page.getByRole('heading', { name: 'Chats' })).toBeVisible();
  const breadcrumb = page.getByRole('navigation', { name: 'breadcrumb' });
  await expect(breadcrumb).toHaveCount(0);
  await expect(
    page.getByRole('link', { name: 'New chat' }).first(),
  ).toBeVisible();
  // The prototype shows the floating pill on the new chat and on a thread
  // only; the Chats list has none.
  await expect(
    page.getByRole('button', { name: 'Chat actions', exact: true }),
  ).toHaveCount(0);
  const chatHeading = page.locator('#main h1');
  const pageHeading = page.getByRole('heading', { name: 'Chats' });
  expect(await pageHeading.locator('..').getAttribute('class')).not.toContain(
    'border-b',
  );
  const primaryNavigation = page.getByRole('navigation', {
    name: 'Primary navigation',
  });
  await expect(
    primaryNavigation.getByRole('link', { name: 'New chat', exact: true }),
  ).toBeVisible();
  await expect(
    primaryNavigation.getByRole('link', { name: 'Chats', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText('Recent', { exact: true })).toBeVisible();
  const recent = page.getByRole('group', { name: 'Recent chats' });
  const recentLink = recent
    .getByRole('link', {
      name: /Bagaimana upaya hukum/,
    })
    .first();
  await expect(recentLink).toBeVisible();
  const recentRow = recentLink.locator('xpath=..');
  const recentAction = recentRow.locator('button');
  await expect(recentAction).toBeVisible();
  const [recentLinkBox, recentActionBox] = await Promise.all([
    recentLink.boundingBox(),
    recentAction.boundingBox(),
  ]);
  expect(recentLinkBox).not.toBeNull();
  expect(recentActionBox).not.toBeNull();
  expect(
    Math.abs(
      recentLinkBox!.y +
        recentLinkBox!.height / 2 -
        (recentActionBox!.y + recentActionBox!.height / 2),
    ),
  ).toBeLessThan(8);
  await expect(
    page.getByRole('link', { name: 'View all chats', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'New chat', exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText('Today', { exact: true })).toBeVisible();
  const history = page.getByRole('region', { name: 'Today' });
  await expect(
    history.getByRole('link', { name: /Bagaimana upaya hukum/ }).first(),
  ).toBeVisible();
  await mkdir('test-results/f4-chat', { recursive: true });
  await page.screenshot({
    path: 'test-results/f4-chat/task-15-chats-history-light.png',
    fullPage: true,
  });
  const historyAxe = await new AxeBuilder({ page }).include('main').analyze();
  expect(historyAxe.violations.map((violation) => violation.id)).toEqual([]);

  await page.setViewportSize({ width: 390, height: 844 });
  const openNavigation = page.getByRole('button', { name: 'Open navigation' });
  await openNavigation.click();
  const mobileSidebar = page.getByRole('dialog', { name: 'Sidebar' });
  const mobileRecentLink = mobileSidebar
    .getByRole('group', { name: 'Recent chats' })
    .getByRole('link', { name: /Bagaimana upaya hukum/ })
    .first();
  const mobileRecentHref = await mobileRecentLink.getAttribute('href');
  expect(mobileRecentHref).not.toBeNull();
  await mobileRecentLink.click();
  await expect(page).toHaveURL(`${stack.publicUrl}${mobileRecentHref}`);
  const recentSheetClosed = await expect(mobileSidebar)
    .toBeHidden({ timeout: 1000 })
    .then(() => true)
    .catch(async () => {
      await mobileSidebar
        .getByRole('button', { name: 'Close navigation', exact: true })
        .click();
      return false;
    });
  const recentHeading = page.locator('#main h1');
  const recentHeadingFocused = await expect
    .poll(() =>
      recentHeading.evaluate((heading) => document.activeElement === heading),
    )
    .toBe(true)
    .then(() => true)
    .catch(() => false);
  await openNavigation.click();
  await mobileSidebar
    .getByRole('link', { name: 'View all chats', exact: true })
    .click();
  await expect(page).toHaveURL(`${stack.publicUrl}/chats`);
  const viewAllSheetClosed = await expect(mobileSidebar)
    .toBeHidden({ timeout: 1000 })
    .then(() => true)
    .catch(async () => {
      await mobileSidebar
        .getByRole('button', { name: 'Close navigation', exact: true })
        .click();
      return false;
    });
  const viewAllHeadingFocused = await expect
    .poll(() =>
      page
        .getByRole('heading', { name: 'Chats' })
        .evaluate((heading) => document.activeElement === heading),
    )
    .toBe(true)
    .then(() => true)
    .catch(() => false);
  await page.goto(`${stack.publicUrl}${mobileRecentHref}`);
  await expect(chatHeading).toHaveText(/.+/);
  await expect(chatHeading).not.toHaveText('Mobile title event update');
  const mobileChatId = new URL(mobileRecentHref!, stack.publicUrl).pathname
    .split('/')
    .at(-1)!;
  const eventTitleResponse = await page.request.patch(
    `${stack.apiUrl}/api/chats/${mobileChatId}`,
    {
      headers: { ...headers, 'content-type': 'application/json' },
      data: { title: 'Mobile title event update' },
    },
  );
  expect(eventTitleResponse.status()).toBe(204);
  const titleUpdatedInMountedThread = await expect(chatHeading)
    .toHaveText('Mobile title event update')
    .then(() => true)
    .catch(() => false);
  expect({
    recentSheetClosed,
    recentHeadingFocused,
    viewAllSheetClosed,
    viewAllHeadingFocused,
    titleUpdatedInMountedThread,
  }).toEqual({
    recentSheetClosed: true,
    recentHeadingFocused: true,
    viewAllSheetClosed: true,
    viewAllHeadingFocused: true,
    titleUpdatedInMountedThread: true,
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${stack.publicUrl}/chats`);

  await recentAction.focus();
  await page.keyboard.press('Enter');
  const renameMenuItem = page.getByRole('menuitem', { name: 'Rename' });
  const deleteMenuItem = page.getByRole('menuitem', { name: 'Delete' });
  await expect(renameMenuItem).toBeVisible();
  await expect(deleteMenuItem).toBeVisible();
  await expect(page.getByRole('menu')).toHaveCSS('opacity', '1');
  // Menu items are plain; red is reserved (LEX-DS-001 §2).
  await expect(deleteMenuItem).toHaveAttribute('data-variant', 'default');
  await expect(deleteMenuItem.locator('svg')).toBeVisible();
  await page.screenshot({
    path: 'test-results/f4-chat/task-15-chat-actions-menu.png',
    fullPage: true,
  });
  await page.keyboard.press('Escape');
  await recentAction.click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await expect(page.getByRole('dialog', { name: 'Rename chat' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Chat title' })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Save', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Cancel', exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: 'test-results/f4-chat/task-15-chat-rename-inline.png',
    fullPage: true,
  });
  await page.getByRole('textbox', { name: 'Chat title' }).press('Escape');
  await expect(page.getByRole('dialog', { name: 'Rename chat' })).toHaveCount(
    0,
  );

  const search = page.getByRole('textbox', { name: 'Search chats' });
  await search.fill('wanprestasi');
  await search.press('Control+Alt+n');
  await expect(page).toHaveURL(`${stack.publicUrl}/chats`);
  await expect(search).toHaveValue('wanprestasi');
  expect(searchRequests).toEqual([]);
  await search.press('Enter');
  await expect(page.getByText('2 chats', { exact: true })).toBeVisible();
  await expect(page.getByText(/wanprestasi/i).last()).toBeVisible();
  expect(searchRequests).toEqual(['POST']);
  await page.screenshot({
    path: 'test-results/f4-chat/task-15-chats-search-light.png',
    fullPage: true,
  });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({
    path: 'test-results/f4-chat/task-15-chats-search-dark.png',
    fullPage: true,
  });
  await page.emulateMedia({ colorScheme: 'light' });

  const latestRecentLink = recent.locator(`a[href="/chats/${secondChatId}"]`);
  const latestRecentRow = latestRecentLink.locator('xpath=..');
  const latestRecentAction = latestRecentRow.locator('button');
  const latestHref = await latestRecentLink.getAttribute('href');
  expect(latestHref).not.toBeNull();
  const searchedChatId = new URL(latestHref!, stack.publicUrl).pathname
    .split('/')
    .at(-1)!;
  await latestRecentAction.click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const sidebarTitle = page.getByRole('textbox', { name: 'Chat title' });
  await sidebarTitle.fill('Employment agreement review');
  await sidebarTitle.press('Enter');
  await expect(
    page
      .getByRole('main')
      .getByText('Employment agreement review', { exact: true }),
  ).toBeVisible();
  const renamedSearchChat = await page.request.get(
    `${stack.apiUrl}/api/chats/${searchedChatId}`,
    { headers },
  );
  expect((await renamedSearchChat.json()).title).toBe(
    'Employment agreement review',
  );

  const renamedRecentLink = recent.getByRole('link', {
    name: 'Employment agreement review',
    exact: true,
  });
  const renamedHref = await renamedRecentLink.getAttribute('href');
  expect(renamedHref).not.toBeNull();
  const renamedChatId = new URL(renamedHref!, stack.publicUrl).pathname
    .split('/')
    .at(-1)!;
  await renamedRecentLink.locator('xpath=..').locator('button').click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(
    page.getByRole('heading', { name: 'Delete this chat?' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete chat' })).toBeVisible();
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(page.locator('[data-slot="alert-dialog-content"]')).toHaveCSS(
    'opacity',
    '1',
  );
  await page.screenshot({
    path: 'test-results/f4-chat/task-15-delete-confirm-search.png',
    fullPage: true,
  });
  // The list drops the chat optimistically; wait for the server to confirm.
  const deleted = page.waitForResponse(
    (response) =>
      response.request().method() === 'DELETE' &&
      new URL(response.url()).pathname === `/api/chats/${renamedChatId}`,
  );
  await page.getByRole('button', { name: 'Delete chat' }).click();
  expect((await deleted).status()).toBe(204);
  await expect(page.getByText('1 chat', { exact: true })).toBeVisible();
  await expect(
    page
      .getByRole('main')
      .getByText('Employment agreement review', { exact: true }),
  ).toHaveCount(0);
  expect(
    (
      await page.request.get(`${stack.apiUrl}/api/chats/${renamedChatId}`, {
        headers,
      })
    ).status(),
  ).toBe(404);

  await search.fill('praperadilan');
  await search.press('Enter');
  await expect(page.getByText('No chats match “praperadilan”')).toBeVisible();
  await page.screenshot({
    path: 'test-results/f4-chat/task-15-chats-no-results-light.png',
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(
    history.getByRole('link', { name: /Bagaimana upaya hukum/ }).first(),
  ).toBeVisible();
  await page.locator('body').click({ position: { x: 800, y: 800 } });
  await page.keyboard.press('Control+Alt+n');
  await expect(page).toHaveURL(`${stack.publicUrl}/workspace`);
  await page.goto(`${stack.publicUrl}/chats`);

  await page.goto(`${stack.publicUrl}/chats/${chatId}`);
  await expect(breadcrumb).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Chat actions', exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole('button', { name: 'Stop generating' }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: /^Chat actions for/ }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(
    page.getByRole('heading', { name: 'Delete this chat?' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete chat' })).toBeVisible();
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(page.locator('[data-slot="alert-dialog-content"]')).toHaveCSS(
    'opacity',
    '1',
  );
  await page.screenshot({
    path: 'test-results/f4-chat/task-15-delete-confirm-current-chat.png',
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Delete chat' }).click();
  await expect(page).toHaveURL(`${stack.publicUrl}/workspace`);
  expect(
    (
      await page.request.get(`${stack.apiUrl}/api/chats/${chatId}`, { headers })
    ).status(),
  ).toBe(404);
  await page.goto(`${stack.publicUrl}/chats/${chatId}/unmatched`);
  await expect(
    page.getByRole('heading', { name: 'Page not found' }),
  ).toBeVisible();
  await page.goto(`${stack.publicUrl}/chats`);
  await expect(
    page.locator('[data-slot="empty-title"]', { hasText: 'No chats yet' }),
  ).toBeVisible();
  await expect(page.locator('[data-slot="empty"]')).toHaveCSS(
    'padding-top',
    '64px',
  );
  await expect(page.locator('[data-slot="empty"]')).toHaveCSS(
    'padding-bottom',
    '64px',
  );
  await page.screenshot({
    path: 'test-results/f4-chat/task-15-chats-empty.png',
    fullPage: true,
  });
  for (const width of [390, 767, 768]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.getByRole('heading', { name: 'Chats' })).toBeVisible();
    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(hasHorizontalOverflow, `overflow at ${width}px`).toBe(false);
    if (width === 390) {
      await page.screenshot({
        path: 'test-results/f4-chat/task-15-chats-empty-mobile.png',
        fullPage: true,
      });
    }
  }
});

test('search opens an inactive message branch, scrolls and highlights it, while title search preserves that branch', async ({
  page,
}) => {
  test.setTimeout(45_000);
  const stack = descriptor();
  const headers = await authenticateApi(page.request, {
    name: 'Branch Search Proof',
    email: `branch-search-${randomUUID()}@example.test`,
  });
  const onboarded = await page.request.post(
    `${stack.apiUrl}/api/identity/onboarding/complete`,
    { headers, data: {} },
  );
  expect(onboarded.status()).toBe(204);

  const chatId = randomUUID();
  const rootUserId = randomUUID();
  const rootAssistantId = randomUUID();
  const inactiveUserId = randomUUID();
  const inactiveAssistantId = randomUUID();
  const rootRunId = randomUUID();
  const inactiveRunId = randomUUID();
  const timestamp = new Date().toISOString();
  let viewedLeafId = rootAssistantId;
  let searchMode: 'inactive' | 'title' = 'inactive';
  const resolvedMatches: string[] = [];
  const tree = () => ({
    id: chatId,
    title: 'Branch fixture',
    messages: [
      {
        id: rootUserId,
        role: 'user',
        parentId: null,
        text: 'Root question',
        effort: 'high',
        createdAt: timestamp,
      },
      {
        id: rootAssistantId,
        role: 'assistant',
        parentId: rootUserId,
        runId: rootRunId,
        text: 'Root branch answer',
        status: 'completed',
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        createdAt: timestamp,
      },
      {
        id: inactiveUserId,
        role: 'user',
        parentId: null,
        text: 'A message from the inactive branch',
        effort: 'high',
        createdAt: timestamp,
      },
      {
        id: inactiveAssistantId,
        role: 'assistant',
        parentId: inactiveUserId,
        runId: inactiveRunId,
        text: 'Inactive branch answer',
        status: 'completed',
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        createdAt: timestamp,
      },
    ],
    viewedLeafId,
    access: 'owner',
    createdAt: timestamp,
    updatedAt: timestamp,
  });

  await page.addInitScript(() => {
    const native = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (...args) {
      this.dataset.scrollIntoViewCalled = 'true';
      native?.apply(this, args);
    };
  });
  await page.route('**/api/chats/search', async (route) => {
    const messageId = searchMode === 'inactive' ? inactiveUserId : null;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        items: [
          {
            chatId,
            title: 'Branch fixture',
            messageId,
            excerpt:
              searchMode === 'inactive'
                ? 'A message from the inactive branch'
                : 'Branch fixture',
            matchStart: 0,
            matchEnd: 6,
            updatedAt: timestamp,
          },
        ],
        pageInfo: { nextCursor: null },
      }),
    });
  });
  await page.route(
    `**/api/chats/${chatId}/search-match/${inactiveUserId}`,
    async (route) => {
      resolvedMatches.push(inactiveUserId);
      viewedLeafId = inactiveAssistantId;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          leafId: inactiveAssistantId,
          messageId: inactiveUserId,
        }),
      });
    },
  );
  await page.route(`**/api/chats/${chatId}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(tree()),
    });
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${stack.publicUrl}/chats`);
  const search = page.getByRole('textbox', { name: 'Search chats' });
  await search.fill('inactive');
  await search.press('Enter');
  await page.getByRole('button', { name: /Branch fixture/ }).click();
  await expect(page).toHaveURL(`${stack.publicUrl}/chats/${chatId}`);
  await expect.poll(() => resolvedMatches.length).toBe(1);
  expect(viewedLeafId).toBe(inactiveAssistantId);
  const target = page.locator(`[data-message-id="${inactiveUserId}"]`);
  await expect(target).toBeVisible();
  await expect(target).toBeInViewport({ ratio: 0.5 });
  await expect(target).toHaveAttribute('data-scroll-into-view-called', 'true');
  await expect(target).toHaveAttribute('data-search-highlight', 'true');
  await expect
    .poll(() => target.getAttribute('data-search-highlight'), {
      timeout: 3_000,
    })
    .toBeNull();

  searchMode = 'title';
  await page.goto(`${stack.publicUrl}/chats`);
  const titleSearch = page.getByRole('textbox', { name: 'Search chats' });
  await titleSearch.fill('Branch fixture');
  await titleSearch.press('Enter');
  await page.getByRole('button', { name: /Branch fixture/ }).click();
  await expect(page).toHaveURL(`${stack.publicUrl}/chats/${chatId}`);
  await expect(
    page.locator(`[data-message-id="${inactiveUserId}"]`),
  ).toBeVisible();
  expect(resolvedMatches).toEqual([inactiveUserId]);
  expect(viewedLeafId).toBe(inactiveAssistantId);
});

test('workspace navigation order and keyboard access survive collapsed sidebar state', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const stack = descriptor();
  const headers = await authenticateApi(page.request, {
    name: 'Ayu Wardani',
    email: `navigation-history-${randomUUID()}@example.test`,
  });
  const onboarded = await page.request.post(
    `${stack.apiUrl}/api/identity/onboarding/complete`,
    { headers, data: {} },
  );
  expect(onboarded.status()).toBe(204);

  const chatId = randomUUID();
  const created = await page.request.post(`${stack.apiUrl}/api/chats`, {
    headers,
    data: {
      chatId,
      userMessageId: randomUUID(),
      requestId: randomUUID(),
      text: 'Bagaimana kewajiban para pihak dalam perjanjian kerja sama?',
      effort: 'high',
    },
  });
  expect(created.status()).toBe(201);
  const title = 'Perjanjian kerja sama';
  const renamed = await page.request.patch(
    `${stack.apiUrl}/api/chats/${chatId}`,
    {
      headers: { ...headers, 'content-type': 'application/json' },
      data: { title },
    },
  );
  expect(renamed.status()).toBe(204);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${stack.publicUrl}/workspace`);
  const workspaceSidebar = page.getByRole('complementary', {
    name: 'Workspace navigation',
  });
  const primary = workspaceSidebar.getByRole('navigation', {
    name: 'Primary navigation',
  });
  const newChat = primary.getByRole('link', { name: 'New chat', exact: true });
  const chats = primary.getByRole('link', { name: 'Chats', exact: true });
  const library = primary.getByRole('link', { name: 'Library', exact: true });
  const libraryToggle = primary.getByRole('button', {
    name: 'Toggle Library navigation',
    exact: true,
  });
  const libraryFiles = primary.getByRole('link', {
    name: 'Files',
    exact: true,
  });
  const libraryTemplates = primary.getByRole('link', {
    name: 'Templates',
    exact: true,
  });
  const workflows = primary.getByRole('link', {
    name: 'Workflows',
    exact: true,
  });
  const skills = primary.getByRole('link', { name: 'Skills', exact: true });
  const tabularReviews = primary.getByRole('link', {
    name: 'Tabular reviews',
    exact: true,
  });
  const matters = primary.getByRole('link', { name: 'Matters', exact: true });
  const mattersToggle = primary.getByRole('button', {
    name: 'Toggle Matters navigation',
    exact: true,
  });
  const recentGroup = workspaceSidebar.getByRole('group', {
    name: 'Recent chats',
  });
  const recentLink = recentGroup.getByRole('link', {
    name: title,
    exact: true,
  });

  await expect(newChat).toHaveAttribute('href', '/workspace');
  await expect(newChat).toHaveAttribute('aria-current', 'page');
  await expect(chats).toHaveAttribute('href', '/chats');
  await expect(chats).not.toHaveAttribute('aria-current', 'page');
  await expect(recentLink).toHaveAttribute('href', `/chats/${chatId}`);
  await expect(skills).toHaveAttribute('href', '/skills');
  const primaryHrefs = await primary
    .getByRole('link')
    .evaluateAll((links) =>
      links.map((link) => (link as HTMLAnchorElement).getAttribute('href')),
    );
  // Assistant (links to New chat), its sub-items New chat and Chats, then the
  // Library group — open by default in r21 — whose trigger and Files sub-item
  // both link to the personal files collection, then Workflows, Skills,
  // Reviews (F13), and the Matters group, also open by default as in r18.
  expect(primaryHrefs).toEqual([
    '/workspace',
    '/workspace',
    '/chats',
    '/library/personal/files',
    '/library/personal/files',
    '/library/personal/templates',
    '/workflows',
    '/skills',
    '/reviews',
    '/matters',
    '/matters',
  ]);
  const recentFollowsPrimary = await primary.evaluate((nav) => {
    const recent = document.querySelector(
      '[role="group"][aria-label="Recent chats"]',
    );
    return Boolean(
      recent &&
      nav.compareDocumentPosition(recent) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
  expect(recentFollowsPrimary).toBe(true);
  const sidebarRoutes = await workspaceSidebar
    .getByRole('link')
    .evaluateAll((links) =>
      links.map((link) => ({
        name: link.textContent?.trim() ?? '',
        href: (link as HTMLAnchorElement).getAttribute('href') ?? '',
      })),
    );
  expect(
    sidebarRoutes.some(
      ({ name, href }) =>
        /home|conversations/i.test(name) ||
        /\/(home|conversations)(\/|$)/.test(href),
    ),
  ).toBe(false);

  await newChat.focus();
  await page.keyboard.press('Tab');
  await expect(chats).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${stack.publicUrl}/chats`);
  await expect(chats).toHaveAttribute('aria-current', 'page');
  await chats.focus();
  await page.keyboard.press('Tab');
  // The Library and Matters groups sit between Assistant and Recent chats and
  // stay open by default (r21/r18), so their sub-items are tabbable before
  // Recent.
  await expect(library).toBeFocused();
  await expect(library).toHaveAttribute('href', '/library/personal/files');
  await page.keyboard.press('Tab');
  await expect(libraryToggle).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(libraryFiles).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(libraryTemplates).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(workflows).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(skills).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(tabularReviews).toBeFocused();
  await expect(tabularReviews).toHaveAttribute('href', '/reviews');
  await page.keyboard.press('Tab');
  await expect(matters).toBeFocused();
  await expect(matters).toHaveAttribute('href', '/matters');
  await page.keyboard.press('Tab');
  await expect(mattersToggle).toBeFocused();
  await page.keyboard.press('Tab');
  const allMatters = primary.getByRole('link', {
    name: 'All matters',
    exact: true,
  });
  await expect(allMatters).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(recentLink).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${stack.publicUrl}/chats/${chatId}`);
  await expect(recentLink).toHaveAttribute('aria-current', 'page');
  await expect(newChat).not.toHaveAttribute('aria-current', 'page');
  await expect(chats).not.toHaveAttribute('aria-current', 'page');

  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(recentGroup).toHaveCount(0);
  // Collapsed (F4.1 prototype screen 32): one Assistant icon plus the Library
  // and Matters icons. Each opens a menu with its destinations, so they stay
  // reachable by keyboard without expanding the sidebar.
  const assistantMenu = primary.getByRole('button', {
    name: 'Assistant navigation',
    exact: true,
  });
  const libraryMenu = primary.getByRole('button', {
    name: 'Library navigation',
    exact: true,
  });
  const mattersMenu = primary.getByRole('button', {
    name: 'Matters navigation',
    exact: true,
  });
  const menuNewChat = page.getByRole('menuitem', {
    name: 'New chat',
    exact: true,
  });
  const menuChats = page.getByRole('menuitem', { name: 'Chats', exact: true });
  await expect(assistantMenu).toBeVisible();
  await assistantMenu.focus();
  await page.keyboard.press('Enter');
  await expect(menuNewChat).toBeVisible();
  await expect(menuChats).toBeVisible();
  await expect(menuNewChat).toHaveAttribute('href', '/workspace');
  await expect(menuChats).toHaveAttribute('href', '/chats');
  await menuNewChat.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${stack.publicUrl}/workspace`);
  await assistantMenu.focus();
  await page.keyboard.press('Enter');
  await menuNewChat.focus();
  await page.keyboard.press('ArrowDown');
  await expect(menuChats).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${stack.publicUrl}/chats`);
  await expect(recentGroup).toHaveCount(0);

  await expect(libraryMenu).toBeVisible();
  await libraryMenu.focus();
  await page.keyboard.press('Enter');
  const menuLibraryFiles = page.getByRole('menuitem', {
    name: 'Files',
    exact: true,
  });
  const menuLibraryTemplates = page.getByRole('menuitem', {
    name: 'Templates',
    exact: true,
  });
  await expect(menuLibraryFiles).toBeVisible();
  await expect(menuLibraryFiles).toHaveAttribute(
    'href',
    '/library/personal/files',
  );
  await expect(menuLibraryTemplates).toHaveAttribute(
    'href',
    '/library/personal/templates',
  );
  await page.keyboard.press('Escape');
  await expect(recentGroup).toHaveCount(0);

  await expect(mattersMenu).toBeVisible();
  await mattersMenu.focus();
  await page.keyboard.press('Enter');
  const menuAllMatters = page.getByRole('menuitem', {
    name: 'All matters',
    exact: true,
  });
  await expect(menuAllMatters).toBeVisible();
  await expect(menuAllMatters).toHaveAttribute('href', '/matters');
  await page.keyboard.press('Escape');
  await expect(recentGroup).toHaveCount(0);

  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  await expect(recentGroup).toBeVisible();
  await expect(recentLink).toHaveAttribute('href', `/chats/${chatId}`);
  await chats.focus();
  await page.keyboard.press('Tab');
  await expect(library).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(libraryToggle).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(libraryFiles).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(libraryTemplates).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(workflows).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(skills).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(tabularReviews).toBeFocused();
  await expect(tabularReviews).toHaveAttribute('href', '/reviews');
  await page.keyboard.press('Tab');
  await expect(matters).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(mattersToggle).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(allMatters).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(recentLink).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${stack.publicUrl}/chats/${chatId}`);
  await expect(recentLink).toHaveAttribute('aria-current', 'page');
  await expect(newChat).not.toHaveAttribute('aria-current', 'page');
  await expect(chats).not.toHaveAttribute('aria-current', 'page');
});
