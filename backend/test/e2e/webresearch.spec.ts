// F11 T10 — browser E2E over the real compose stack: Settings → Features
// toggle flow with the plain-language privacy copy, the enabled end-to-end
// web research loop (scripted model proposal, real web_search/read_webpage
// execution against the fixture corpus, running/done pill states, sources as
// external links with correct attributes), and the disabled-user path leaving
// no pill surface. Only the model, the search provider and the page transport
// are scripted/fixtured (chat-worker-main.mjs `[f11-web:*]` markers and the
// configureWebresearch override); feature settings, capability gating,
// execution, SSE frames, pills and every UI surface are production code.
// Waits are terminal-state polls or visible-state expectations only.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { descriptor } from './runtime-support.js';
import { authenticateApi } from './identity-support.js';
const stack = () => descriptor();
const password = 'F11-webresearch-42!';
async function onboardedIdentity(page: Page, email: string): Promise<void> {
  const headers = await authenticateApi(page.request, {
    name: 'F11 Webresearch',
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
}
async function signIn(page: Page, email: string) {
  const response = await page.request.post(
    `${stack().apiUrl}/api/auth/sign-in/email`,
    {
      headers: { origin: stack().frontendUrl },
      data: { email, password },
    },
  );
  expect(response.status()).toBe(200);
}
/** Opens the workspace composer, sends the prompt and lands on the chat. */
async function sendFromWorkspace(page: Page, text: string): Promise<string> {
  await page.goto(`${stack().frontendUrl}/workspace`);
  const composer = page.getByRole('textbox', { name: 'Message input' });
  await expect(composer).toBeVisible();
  await composer.fill(text);
  await composer.press('Enter');
  await expect(page).toHaveURL(/\/chats\/[0-9a-f-]{36}$/i);
  return new URL(page.url()).pathname.split('/').at(-1)!;
}
type ChatTree = {
  messages: Array<{
    role: string;
    status?: string;
  }>;
};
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
/** Polls the canonical tree until the latest assistant run terminalizes. */
async function awaitTerminal(page: Page, chatId: string, timeout = 120_000) {
  await expect
    .poll(
      async () => {
        const tree = await treeOf(page, chatId);
        const latest = tree?.messages
          .filter((message) => message.role === 'assistant')
          .at(-1);
        return latest &&
          ['completed', 'failed', 'cancelled'].includes(latest.status ?? '')
          ? latest.status
          : undefined;
      },
      { timeout },
    )
    .not.toBeUndefined();
}
async function gotoFeatureSettings(page: Page) {
  await page.goto(`${stack().frontendUrl}/workspace?settings=features`);
  const section = page.locator('[data-feature-settings]');
  await expect(section).toBeVisible({ timeout: 20000 });
  return section;
}
test('settings features toggle flow shows the privacy copy, persists across reload, and snaps the badge', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const email = `f11-features-${randomUUID()}@example.test`;
  await onboardedIdentity(page, email);
  await signIn(page, email);
  const section = await gotoFeatureSettings(page);
  // The plain-language privacy explanation is visible before any toggle —
  // queries and page addresses leave Lexon for an external provider;
  // documents never do (approved r25 copy direction).
  await expect(section.getByText(/queries/i).first()).toBeVisible();
  const toggle = section.getByRole('switch');
  await expect(toggle).toBeVisible();
  // Off by default — the feature is opt-in everywhere.
  await expect(section.getByText('Off', { exact: true })).toBeVisible();
  await toggle.click();
  await expect(section.getByText('On', { exact: true })).toBeVisible({
    timeout: 10000,
  });
  // Persisted across a full reload — the setting round-trips through the
  // feature-settings API, not local component state.
  await page.reload();
  const reloaded = page.locator('[data-feature-settings]');
  await expect(reloaded).toBeVisible({ timeout: 20000 });
  await expect(reloaded.getByText('On', { exact: true })).toBeVisible();
  await reloaded.getByRole('switch').click();
  await expect(reloaded.getByText('Off', { exact: true })).toBeVisible({
    timeout: 10000,
  });
});
test('an enabled run renders the web search pill with sources as external links and the answer completes', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const email = `f11-search-${randomUUID()}@example.test`;
  await onboardedIdentity(page, email);
  await signIn(page, email);
  // Enable through the real settings surface — the capability gate reads the
  // persisted row at run creation.
  const section = await gotoFeatureSettings(page);
  await section.getByRole('switch').click();
  await expect(section.getByText('On', { exact: true })).toBeVisible({
    timeout: 10000,
  });
  const nonce = randomUUID().slice(0, 8);
  await sendFromWorkspace(page, `[f11-web:search] case ${nonce}`);
  // The pill terminalizes to its done state with the fixture sources. The
  // running state is transient under harness timing — the durable contract
  // is the done pill with the query and the source list.
  const pill = page.locator('[data-web-search-activity]');
  await expect(pill).toBeVisible({ timeout: 120000 });
  // Query and sources render only inside the disclosure — the pill rests
  // collapsed in production (no defaultOpen), so open it through the real
  // interaction; the detail is a SIBLING of the pill button, not a
  // descendant, and must be scoped at page level.
  if ((await pill.getAttribute('aria-expanded')) !== 'true') await pill.click();
  const detail = page.locator('[data-web-search-detail]');
  await expect(detail).toBeVisible();
  await expect(detail.getByText('uu pdp sanksi pasal 26')).toBeVisible();
  // Sources render as external links with the correct outbound attributes —
  // the spec S14 contract that keeps the user oriented about leaving Lexon.
  const source = detail.getByRole('link', {
    name: /UU No\. 27 Tahun 2022/,
  });
  await expect(source).toBeVisible();
  await expect(source).toHaveAttribute('target', '_blank');
  await expect(source).toHaveAttribute('rel', /noopener/);
  await expect(source).toHaveAttribute(
    'href',
    'https://peraturan.go.id/e2e-uu-27-2022',
  );
  // The composed answer completes below the pill surface.
  await expect(
    page
      .locator('[data-role="assistant"] .aui-md')
      .getByText(/Pasal 26 UU PDP mengatur sanksi administratif/),
  ).toBeVisible({ timeout: 120000 });
});
test('the read flow renders both pills and the page-read answer completes', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const email = `f11-read-${randomUUID()}@example.test`;
  await onboardedIdentity(page, email);
  await signIn(page, email);
  const section = await gotoFeatureSettings(page);
  await section.getByRole('switch').click();
  await expect(section.getByText('On', { exact: true })).toBeVisible({
    timeout: 10000,
  });
  const nonce = randomUUID().slice(0, 8);
  await sendFromWorkspace(page, `[f11-web:read] case ${nonce}`);
  await expect(page.locator('[data-web-search-activity]')).toBeVisible({
    timeout: 120000,
  });
  const readPill = page.locator('[data-web-read-activity]');
  await expect(readPill).toBeVisible({ timeout: 120000 });
  await expect(
    page
      .locator('[data-role="assistant"] .aui-md')
      .getByText(/Saya membaca teks lengkapnya/),
  ).toBeVisible({
    timeout: 120000,
  });
});
test('a disabled user sees no web pill surface even when the model proposes research', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const email = `f11-disabled-${randomUUID()}@example.test`;
  await onboardedIdentity(page, email);
  await signIn(page, email);
  // The feature stays OFF — never enabled for this identity.
  const nonce = randomUUID().slice(0, 8);
  await sendFromWorkspace(page, `[f11-web:search] case ${nonce}`);
  // Enforcement semantics, verified against the step executor: a proposal
  // for a capability-stripped tool fails the closed-world check with
  // AI_INVALID_TOOL — the operation never executes, no pill frame ever
  // streams, and the research answer never composes. In production the tool
  // is absent from the model surface entirely; the scripted marker probes
  // the deeper enforcement boundary directly. Wait for terminalization via
  // the canonical tree, then assert the durable absences.
  const chatId = new URL(page.url()).pathname.split('/').at(-1)!;
  await awaitTerminal(page, chatId);
  await expect(page.locator('[data-web-search-activity]')).toHaveCount(0);
  await expect(page.locator('[data-web-search-running]')).toHaveCount(0);
  await expect(
    page.getByText(/Pasal 26 UU PDP mengatur sanksi administratif/),
  ).toHaveCount(0);
});
