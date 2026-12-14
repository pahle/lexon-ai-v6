// F21 T10 visual captures for the approved r28 skills states. The captures
// use real auth, organization, skills REST data, matter pins, composer wiring,
// and the deterministic canonical-chat fixture for terminal assistant turns.
// No baseline is promoted here: moving the ids to pending only makes the
// Linux captures available for STOP(d) adjudication.
import { expect, test, type Page } from '@playwright/test';
import { descriptor } from './runtime-support.js';
import {
  brandFixedTime,
  captureBrandViews,
  hideDevOverlayOnLoad,
} from './brand-visual-support.js';
import { gotoWorkspace, teamWorld } from './brand-visual-world.js';
import { ayu } from './prototype-fixtures.js';
import { calm, openThread } from './brand-visual-chat-support.js';
import type { ChatEnv } from './brand-visual-chat-support.js';
import { startTeamChatStates } from './brand-visual-chats-settings-support.js';

const stack = () => descriptor();
const skillKey = (key: string) => encodeURIComponent(key);
const firmSkillName = 'lease-termination-firm';
const firmSkillDescription =
  'Commercial lease termination analysis using the firm somasi-first position.';
const personalSkillName = 'my-nda-pass';
const personalSkillDescription =
  'Personal short-form NDA review positions and escalation triggers.';
const firmSkillBody = `# Lease termination — firm positions

For commercial lease termination, first establish the breach and evidence trail. Do not treat inspection failure alone as sufficient: connect it to the lease covenant, statutory duty, or repeated notice pattern.

The firm position is to consider a somasi before unilateral termination unless the lease or urgent safety facts make notice impractical.`;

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
  expect(response.status(), `${options.method ?? 'GET'} ${path}`).toBe(
    options.expected ?? 200,
  );
  return response;
}

/** Idempotently seeds the canonical organization skill and its two reference
 * files. Capture reruns in a reused compose stack must converge, not conflict. */
async function ensureFirmSkill(page: Page) {
  const listed = await api(
    page,
    `/api/skills?q=${encodeURIComponent(firmSkillName)}`,
  );
  const body = (await listed.json()) as {
    skills: Array<{ key: string; name: string; scope: string }>;
  };
  let key = body.skills.find(
    (skill) => skill.name === firmSkillName && skill.scope === 'organization',
  )?.key;
  if (!key) {
    const created = await api(page, '/api/skills', {
      data: {
        scope: 'organization',
        visibility: 'organization',
        name: firmSkillName,
        description: firmSkillDescription,
        license: 'Firm confidential',
        compatibility: 'Lexon workspace',
        metadata: { practice_area: 'commercial-property' },
        body: firmSkillBody,
      },
      expected: 201,
    });
    key = ((await created.json()) as { key: string }).key;
  }
  for (const [sortOrder, path, content] of [
    [
      0,
      'references/civil-code.md',
      '# Civil code\n\nStart with KUHPerdata Articles 1266 and 1243 before assessing termination remedies.',
    ],
    [
      1,
      'references/termination-checklist.md',
      '# Termination checklist\n\nPreserve inspection evidence, review notice duties, and consider a somasi before unilateral termination.',
    ],
  ] as const)
    await api(page, `/api/skills/${skillKey(key)}/references`, {
      method: 'PUT',
      data: { path, content, sortOrder },
    });
  return key;
}

async function deletePersonalSkillIfPresent(page: Page) {
  const listed = await api(
    page,
    `/api/skills?q=${encodeURIComponent(personalSkillName)}`,
  );
  const body = (await listed.json()) as {
    skills: Array<{ key: string; name: string; scope: string }>;
  };
  const existing = body.skills.find(
    (skill) => skill.name === personalSkillName && skill.scope === 'personal',
  );
  if (existing)
    await api(page, `/api/skills/${skillKey(existing.key)}`, {
      method: 'DELETE',
      expected: 204,
    });
}

async function seedPersonalSkill(page: Page) {
  const created = await api(page, '/api/skills', {
    data: {
      scope: 'personal',
      name: personalSkillName,
      description: personalSkillDescription,
      license: 'Personal',
      compatibility: 'Lexon workspace',
      metadata: { practice_area: 'commercial-contracts' },
      body: '# My NDA fast pass\n\nReview short-form NDAs against the personal escalation positions before redlining.',
    },
    expected: 201,
  });
  const key = ((await created.json()) as { key: string }).key;
  await api(page, `/api/skills/${skillKey(key)}/references`, {
    method: 'PUT',
    data: {
      path: 'references/escalation-triggers.md',
      content:
        '# Escalation triggers\n\nEscalate broad indemnities, perpetual confidentiality, and nonstandard governing law.',
      sortOrder: 0,
    },
  });
}

/** Server-generated timestamps are real but volatile. After seeding through
 * the real API, rewrite only the two custom rows' display timestamps to the
 * prototype week so repeated Linux captures compare the same bytes. */
async function installSkillDateFixture(page: Page) {
  const dates: Record<string, string> = {
    [firmSkillName]: '2026-11-12T04:00:00.000Z',
    [personalSkillName]: '2026-11-13T04:00:00.000Z',
  };
  await page.route('**/api/skills**', async (route) => {
    const response = await route.fetch();
    const contentType = response.headers()['content-type'] ?? '';
    if (!contentType.includes('application/json'))
      return route.fulfill({ response });
    const body = (await response.json()) as
      | {
          skills?: Array<{ name?: string; updatedAt?: string }>;
          name?: string;
          updatedAt?: string;
        }
      | undefined;
    const rewrite = (record: { name?: string; updatedAt?: string }) => {
      const fixed = record.name ? dates[record.name] : undefined;
      if (fixed) record.updatedAt = fixed;
    };
    if (body && typeof body === 'object') {
      rewrite(body);
      for (const record of body.skills ?? []) rewrite(record);
    }
    return route.fulfill({ response, json: body });
  });
}

async function openSkills(page: Page, suffix = '') {
  await page.clock.setFixedTime(brandFixedTime);
  const response = await page.goto(`${stack().frontendUrl}/skills${suffix}`);
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Skills' })).toBeVisible();
}

async function openSkillDetail(page: Page, key: string, name: string) {
  await page.clock.setFixedTime(brandFixedTime);
  const response = await page.goto(
    `${stack().frontendUrl}/skills/${skillKey(key)}`,
  );
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { name })).toBeVisible();
}

async function addShareCandidate(
  page: Page,
  name: string,
  role?: 'viewer' | 'editor',
) {
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Add people').fill(name.split(' ')[0] ?? name);
  await dialog
    .getByRole('button', { name: new RegExp(name) })
    .first()
    .click();
  if (role) await dialog.getByLabel(`Role for ${name}`).selectOption(role);
}

test.beforeEach(({ page }) => hideDevOverlayOnLoad(page));

test('skills catalog, detail, share, matter pins, and composer captures', async ({
  page,
  playwright,
}) => {
  test.setTimeout(480_000);
  await teamWorld(page, playwright);
  await gotoWorkspace(page, ayu.firstName);
  // A repeated capture run in a reused stack starts empty even if an earlier
  // attempt reached the personal-skill seed below.
  await deletePersonalSkillIfPresent(page);

  await captureBrandViews(page, 'skills-catalog-empty', {
    open: async () => {
      await openSkills(page);
      await page.getByRole('tab', { name: 'Personal' }).click();
      await expect(page.getByText('No skills here yet')).toBeVisible();
      await calm(page);
    },
  });

  const firmKey = await ensureFirmSkill(page);
  await seedPersonalSkill(page);
  await installSkillDateFixture(page);

  await captureBrandViews(page, 'skills-catalog-populated', {
    open: async () => {
      await openSkills(page);
      await expect(page.getByText(firmSkillName).first()).toBeVisible();
      await expect(
        page.getByText('indonesian-statutory-citation').first(),
      ).toBeVisible();
      await expect(page.getByText(personalSkillName).first()).toBeVisible();
      // r28 deliberately draws the first custom row's menu open.
      await page
        .getByRole('button', { name: `Actions for ${firmSkillName}` })
        .click();
      await expect(
        page.getByRole('menuitem', { name: 'Run in chat' }),
      ).toBeVisible();
      await calm(page);
    },
    close: async () => {
      await page.keyboard.press('Escape');
      await expect(
        page.getByRole('menuitem', { name: 'Run in chat' }),
      ).toHaveCount(0);
    },
    keepFocus: true,
    // Base UI/Floating UI focus guards are intentional transient focus
    // bumpers: aria-hidden + tabbable is axe-core issue #4832, not a resting
    // focus exposure. Exclude exactly those generated spans while the menu
    // is open; every product element remains fully scanned.
    axeExclude: '[data-base-ui-focus-guard]',
  });

  await captureBrandViews(page, 'skill-new', {
    open: async () => {
      await openSkills(page);
      await page.getByRole('button', { name: 'New skill' }).click();
      await expect(
        page.getByRole('dialog').getByText('New skill'),
      ).toBeVisible();
      await calm(page);
    },
    close: async () => {
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    },
  });

  await captureBrandViews(page, 'skill-detail-readonly', {
    open: async () => {
      await openSkillDetail(
        page,
        'builtin:indonesian-statutory-citation',
        'indonesian-statutory-citation',
      );
      await expect(page.getByText('read-only', { exact: true })).toBeVisible();
      await calm(page);
    },
  });

  await captureBrandViews(page, 'skill-detail-editor', {
    open: async () => {
      await openSkillDetail(page, firmKey, firmSkillName);
      await expect(page.locator('#skill-body')).toBeVisible();
      await expect(
        page.getByText('references/termination-checklist.md'),
      ).toBeVisible();
      await calm(page);
    },
  });

  await captureBrandViews(page, 'skill-share-dialog', {
    open: async () => {
      await openSkillDetail(page, firmKey, firmSkillName);
      const sharesLoaded = page.waitForResponse(
        (response) =>
          response.url().includes('/api/skills/') &&
          response.url().endsWith('/shares') &&
          response.status() === 200,
      );
      await page.getByRole('button', { name: 'Share', exact: true }).click();
      await sharesLoaded;
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByText(`Share “${firmSkillName}”`)).toBeVisible();
      await addShareCandidate(page, 'Rizky Pratama', 'editor');
      await addShareCandidate(page, 'Sari Wibowo');
      await expect(
        dialog.getByText('rizky@hukum-nusantara.co.id'),
      ).toBeVisible();
      await calm(page);
    },
    close: async () => {
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    },
  });

  const project = await api(page, '/api/projects', {
    data: { name: 'Jakarta office lease' },
    expected: 201,
  });
  const projectId = ((await project.json()) as { id: string }).id;
  for (const key of [
    firmKey,
    'builtin:uu-pdp-compliance',
    'builtin:indonesian-statutory-citation',
  ])
    await api(
      page,
      `/api/projects/${projectId}/pinned-skills/${skillKey(key)}`,
      { method: 'PUT' },
    );

  await captureBrandViews(page, 'matter-pinned-skills', {
    open: async () => {
      await page.clock.setFixedTime(brandFixedTime);
      const response = await page.goto(
        `${stack().frontendUrl}/matters/${projectId}`,
      );
      expect(response?.status()).toBe(200);
      await expect(
        page.getByRole('heading', { name: 'Jakarta office lease' }),
      ).toBeVisible();
      const card = page.locator('[data-sk-pins]');
      await expect(card).toBeVisible();
      await expect(card.getByText('3 / 8')).toBeVisible();
      // The rows resolve through a second query after the pin count, so the
      // frame must wait for all three before measuring the card geometry —
      // and the rail runs well below the fold on both viewports, so the
      // card is centered explicitly: without the scroll the desktop frame
      // showed zero pinned rows and the mobile frame one clipped row.
      await expect(card.getByRole('button', { name: 'Open' })).toHaveCount(3);
      await expect(card.getByLabel('Pin a skill')).toBeVisible();
      await card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await calm(page);
    },
  });

  const openComposer = async (withWorkflow = false) => {
    await page.clock.setFixedTime(brandFixedTime);
    const workflow = withWorkflow
      ? '?workflowId=a1b2c3d4-1000-4000-8000-000000000001'
      : '';
    const response = await page.goto(
      `${stack().frontendUrl}/chat/new${workflow}`,
    );
    expect(response?.status()).toBe(200);
    const input = page.getByLabel('Message input');
    await expect(input).toBeVisible();
    await input.fill('Can we terminate the Jakarta office lease early?');
  };

  await captureBrandViews(page, 'chat-skill-picker', {
    open: async () => {
      await openComposer();
      await page.getByLabel('Attach skills').click();
      const picker = page.locator('[data-sk-picker]');
      await expect(picker).toBeVisible();
      await picker
        .locator('[data-sk-option]')
        .filter({ hasText: 'indonesian-statutory-citation' })
        .click();
      await expect(
        picker.locator('[data-sk-option][aria-pressed="true"]'),
      ).toHaveCount(1);
      await calm(page);
    },
  });

  await captureBrandViews(page, 'chat-composer-skill-chips', {
    open: async () => {
      await openComposer(true);
      await expect(page.locator('[data-wf-chip]')).toHaveCount(1);
      await page.getByLabel('Attach skills').click();
      const picker = page.locator('[data-sk-picker]');
      await expect(picker).toBeVisible();
      for (const name of [firmSkillName, 'indonesian-statutory-citation'])
        await picker
          .locator('[data-sk-option]')
          .filter({ hasText: name })
          .click();
      await page.keyboard.press('Escape');
      await expect(page.locator('[data-sk-chip]')).toHaveCount(2);
      await expect(page.getByLabel(`Remove ${firmSkillName}`)).toBeVisible();
      await calm(page);
    },
  });
});

test('skill activity rows hydrate and expand in a reloaded assistant turn', async ({
  page,
  playwright,
}) => {
  test.setTimeout(180_000);
  const env: ChatEnv & { teamId: string } = await startTeamChatStates(
    page,
    playwright,
  );
  const answerShown = page.getByText(/Early termination is possible only/);
  const openSkillState = async (state: string) => {
    await openThread(page, env, state, answerShown);
    await expect(page.locator('[data-skill-activity]')).toHaveCount(2);
    await expect(
      page.getByText('Loaded skill: lease-termination-firm'),
    ).toBeVisible();
    await expect(
      page.getByText('Read reference: termination-checklist.md'),
    ).toBeVisible();
    await calm(page);
  };

  await captureBrandViews(page, 'chat-skill-activity', {
    open: () => openSkillState('skill-activity'),
  });

  await captureBrandViews(page, 'chat-skill-reference-expanded', {
    open: async () => {
      await openSkillState('skill-reference-expanded');
      const rows = page.locator('[data-skill-activity]');
      await rows.nth(1).click();
      await expect(
        page
          .locator('[data-skill-activity-detail]')
          .getByText('references/termination-checklist.md'),
      ).toBeVisible();
      await calm(page);
    },
  });
});
