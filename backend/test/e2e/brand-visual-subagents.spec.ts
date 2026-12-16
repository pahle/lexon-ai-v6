// F12 r29 visual captures for the approved subagent states. Real auth,
// organization, shell, and frontend rendering; the chat tree/run stream use
// the deterministic fixture lane shared by the other chat visual states.
// Canonical terminal rows hydrate through the same reload path production
// serves; running rows replay metadata-only live snapshot frames.
import { expect, test } from '@playwright/test';
import {
  captureBrandViews,
  hideDevOverlayOnLoad,
} from './brand-visual-support.js';
import { calm, openThread, type ChatEnv } from './brand-visual-chat-support.js';
import { descriptor } from './runtime-support.js';
import { gotoWorkspace } from './brand-visual-world.js';
import {
  installChatFixtures,
  installRunStreamFixture,
} from './chat-state-fixtures.js';
import {
  adilWorld,
  andi,
  installAdilMemberCount,
  installMatterFixtures,
  signInAs,
} from './matter-state-fixtures.js';

async function startSubagentChatStates(
  page: Parameters<typeof adilWorld>[0],
  playwright: Parameters<typeof adilWorld>[1],
): Promise<ChatEnv> {
  await adilWorld(page, playwright);
  const andiId = await signInAs(page, andi);
  await installAdilMemberCount(page);
  const env: ChatEnv = { stack: descriptor(), state: 'new-chat' };
  await installMatterFixtures(page, () => env.state, {
    userIds: () => ({ [andi.userId]: andiId }),
  });
  await installChatFixtures(
    page,
    () => env.state,
    () => undefined,
  );
  await installRunStreamFixture(page);
  await gotoWorkspace(page, 'Andi');
  return env;
}

test.beforeEach(({ page }) => hideDevOverlayOnLoad(page));

test('running and parallel subagent groups render from live snapshot frames', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  const env = await startSubagentChatStates(page, playwright);
  const activity = page.locator('[data-subagent-activity]');

  const openActive = async (
    state: 'subagents-running' | 'subagents-parallel',
  ) => {
    await openThread(page, env, state, activity, `?capture_state=${state}`);
    await expect(activity).toBeVisible();
    await calm(page);
  };

  await captureBrandViews(page, 'chat-subagents-running', {
    open: async () => {
      await openActive('subagents-running');
      await expect(page.getByText('Started 2 subagents')).toBeVisible();
      await expect(
        page.getByText('Compare termination clauses · Standard · step 7 of 20'),
      ).toBeVisible();
    },
  });

  await captureBrandViews(page, 'chat-subagents-parallel', {
    open: async () => {
      await openActive('subagents-parallel');
      await expect(
        page.getByText('Started 6 subagents — 4 running, 2 queued'),
      ).toBeVisible();
      await expect(
        page.getByText('Summarize payment risk · Standard · queued'),
      ).toBeVisible();
    },
  });
});

test('terminal subagent outcomes hydrate canonically and expand after reload', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  const env = await startSubagentChatStates(page, playwright);
  const activity = page.locator('[data-subagent-activity]');
  const openTerminal = async (state: string) => {
    await openThread(page, env, state, activity);
    await expect(activity).toBeVisible();
    await calm(page);
  };

  await captureBrandViews(page, 'chat-subagents-completed', {
    open: async () => {
      await openTerminal('subagents-completed');
      await expect(page.getByText('2 subagents finished')).toBeVisible();
      await expect(
        page.getByText(
          'Compare termination clauses · Standard · completed in 14 steps',
        ),
      ).toBeVisible();
    },
  });

  await captureBrandViews(page, 'chat-subagents-expanded', {
    open: async () => {
      await openTerminal('subagents-expanded');
      const row = page.locator('[data-subagent-row]').first();
      await row.click();
      await expect(row).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByText('Returned brief')).toBeVisible();
      await expect(
        page.getByText(/only the Beta agreement allows termination/),
      ).toBeVisible();
      await calm(page);
    },
  });

  await captureBrandViews(page, 'chat-subagents-partial', {
    open: async () => {
      await openTerminal('subagents-partial');
      await expect(
        page.getByText('1 subagent stopped at its limit'),
      ).toBeVisible();
      const row = page.locator('[data-subagent-row]').first();
      await row.click();
      await expect(row).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByText('Returned brief')).toBeVisible();
      await expect(page.getByText(/partial brief/)).toBeVisible();
      await calm(page);
    },
  });

  await captureBrandViews(page, 'chat-subagents-failed', {
    open: async () => {
      await openTerminal('subagents-failed');
      await expect(page.getByText('1 subagent couldn’t finish')).toBeVisible();
      await expect(
        page.getByText('Compare liability caps · Standard · couldn’t finish'),
      ).toBeVisible();
    },
  });

  await captureBrandViews(page, 'chat-subagents-cancelled', {
    open: async () => {
      await openTerminal('subagents-cancelled');
      await expect(page.getByText('1 subagent stopped')).toBeVisible();
      await expect(
        page.getByText('Compare termination clauses · Standard · stopped'),
      ).toBeVisible();
    },
  });

  await captureBrandViews(page, 'chat-subagents-history', {
    open: async () => {
      await openTerminal('subagents-history');
      await expect(page.getByText('2 subagents finished')).toBeVisible();
      await expect(page.locator('[data-subagent-detail]')).toHaveCount(0);
    },
  });
});
