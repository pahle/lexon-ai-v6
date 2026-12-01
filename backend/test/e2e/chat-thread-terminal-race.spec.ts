import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { authenticateApi } from './identity-support.js';
import { descriptor } from './runtime-support.js';

// Forced-race harness for the terminal reconcile gap fixed on
// f6-reconcile-terminal (#121): when a regenerate finishes server-side
// before its events stream delivers a single frame, the canonical tree
// carries the new terminal assistant while the flat-list repository and
// visibleMessagesBeforeStop do not. On f6-projects the reconcile drops the
// canonical sibling, the old answer stays the only branch, and the branch
// picker never appears (the run-46453666554 failure at :469). Holding
// /api/runs/:id/events before clicking Regenerate makes that ordering
// deterministic instead of CI-timing-dependent.
test('a stalled regenerate stream still lands the canonical assistant sibling', async ({
  page,
}) => {
  const stack = descriptor();
  const headers = await authenticateApi(page.request, {
    name: 'Terminal Race',
    email: `terminal-race-${randomUUID()}@example.test`,
  });
  const onboarded = await page.request.post(
    `${stack.apiUrl}/api/identity/onboarding/complete`,
    { headers, data: {} },
  );
  expect(onboarded.status()).toBe(204);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${stack.publicUrl}/workspace`);
  const composer = page.getByRole('textbox', { name: 'Message input' });
  await composer.fill('[runtime-proof:edit-unique] review this clause');
  await composer.press('Enter');
  await expect(page).toHaveURL(/\/chats\/[0-9a-f-]{36}$/i);
  await expect(
    page
      .locator('[data-role="assistant"] .aui-md')
      .getByText(/^Edited answer-[0-9a-f-]+\.$/),
  ).toBeVisible({ timeout: 20_000 });

  const userMessage = page.locator('[data-role="user"]');
  const editButton = userMessage.getByRole('button', { name: 'Edit message' });
  await editButton.click();
  const edit = page.getByRole('textbox', { name: 'Edit message input' });
  await expect(edit).toBeFocused();
  await edit.fill('[runtime-proof:edit-unique] revise this clause');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(
    page
      .locator('[data-role="assistant"] .aui-md')
      .getByText(/^Edited answer-[0-9a-f-]+\.$/),
  ).toBeVisible({ timeout: 20_000 });
  const assistantMessage = page.locator('[data-role="assistant"]').last();

  // Hold every run-events stream so the regenerate's frames never reach the
  // flat list; the canonical tree still records the finished run and the
  // tree poll performs the terminal reconcile against a repository that
  // lacks the new sibling. The request stays open until teardown.
  await page.route('**/api/runs/*/events', () => {});

  const previousAnswerText = await assistantMessage
    .locator('.aui-md')
    .innerText();
  await page.getByRole('button', { name: 'Regenerate answer' }).click();
  // POST .../regenerate creates the new sibling already selected server-side
  // (F4 spec): the canonical reconcile lands on the tree's viewedLeaf, so the
  // new answer shows deterministically — "2 / 2", never the old "1 / 2" the
  // earlier reconciliation raced onto.
  await expect(
    assistantMessage.getByRole('button', { name: 'Previous branch' }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    assistantMessage.getByText('2 / 2', { exact: true }),
  ).toBeVisible();
  await expect(
    assistantMessage.getByRole('button', { name: 'Next branch' }),
  ).toBeDisabled();
  await expect(
    assistantMessage
      .locator('.aui-md')
      .getByText(/^Edited answer-[0-9a-f-]+\.$/),
  ).toBeVisible();
  await expect(assistantMessage.locator('.aui-md')).not.toHaveText(
    previousAnswerText,
  );
  // The old answer stays one branch back — the reconcile keeps both siblings.
  await assistantMessage
    .getByRole('button', { name: 'Previous branch' })
    .click();
  await expect(
    page
      .locator('[data-role="assistant"]')
      .last()
      .getByText('1 / 2', { exact: true }),
  ).toBeVisible();
  await expect(
    page.locator('[data-role="assistant"] .aui-md').last(),
  ).toHaveText(previousAnswerText);
});
