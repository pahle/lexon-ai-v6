import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { descriptor } from './runtime-support.js';
import { prepareIdentity } from './brand-visual-world.js';
import { hideDevOverlayOnLoad } from './brand-visual-support.js';
import type { TabularReviewSummary } from '@lexon/contracts';

test.setTimeout(420_000);
test.use({
  reducedMotion: 'reduce',
  locale: 'en-US',
  timezoneId: 'Asia/Jakarta',
});
test.beforeEach(({ page }) => hideDevOverlayOnLoad(page));

const longName =
  'Siti Rahmawati Ningsih — Perjanjian Kerja Sama Operasi Pembangunan dan Pengelolaan Kawasan Industri Terpadu';
const colorChannels = (color: string) => {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) {
    return [1, 3, 5].map(
      (i) => parseInt(hex[1]!.slice(i - 1, i + 1), 16) / 255,
    );
  }
  const rgb =
    /^rgba?\(\s*(\d+(?:\.\d+)?)[,\s]+(\d+(?:\.\d+)?)[,\s]+(\d+(?:\.\d+)?)/i.exec(
      color,
    );
  if (!rgb) throw new Error(`Unsupported color format: ${color}`);
  return rgb.slice(1, 4).map((channel) => Number(channel) / 255);
};
const luminance = (color: string) => {
  const rgb = colorChannels(color);
  const linear = rgb.map((v) =>
    v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
};
const contrast = (a: string, b: string) => {
  const lums = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (lums[0]! + 0.05) / (lums[1]! + 0.05);
};

async function theme(
  page: import('@playwright/test').Page,
  value: 'light' | 'dark',
) {
  await page.emulateMedia({ colorScheme: value });
  await page.evaluate((themeValue) => {
    localStorage.setItem('theme', themeValue);
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'theme',
        newValue: themeValue,
        storageArea: localStorage,
      }),
    );
  }, value);
  await expect(page.locator('html')).toHaveClass(
    value === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/,
  );
}

async function token(page: import('@playwright/test').Page, name: string) {
  return page.evaluate((tokenName) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${tokenName})`;
    probe.style.position = 'absolute';
    probe.style.pointerEvents = 'none';
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, name);
}

const review = (
  id: string,
  name: string,
  status: TabularReviewSummary['status'],
): TabularReviewSummary => ({
  id,
  matterId: null,
  scope: 'standalone',
  name,
  version: 1,
  status,
  rowCount: 4,
  columnCount: 3,
  role: 'owner',
  canEdit: true,
  canRun: true,
  canManageShares: true,
  updatedAt: '2026-11-26T08:00:00.000Z',
});

const reviews = [
  review('00000000-0000-4000-8000-00000000f601', longName, 'rerun_needed'),
  review(
    '00000000-0000-4000-8000-00000000f602',
    'Perbandingan klausul pemutusan kontrak',
    'running',
  ),
  review(
    '00000000-0000-4000-8000-00000000f603',
    'Matriks bukti pembelaan',
    'draft',
  ),
  review(
    '00000000-0000-4000-8000-00000000f604',
    'Checklist due diligence final',
    'complete',
  ),
];

test('F golden flow 6: responsive data views, semantic statuses, axe, and tone contrast', async ({
  page,
}) => {
  await prepareIdentity(page, { name: 'Dewi Lestari' }, 'Partner');
  await page.route(/\/api\/tabular-reviews(?:\?|$)/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: reviews, nextCursor: null }),
    });
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(descriptor().frontendUrl + '/reviews');
  await expect(page.locator('[data-slot="data-table"]')).toBeVisible();
  await expect(page.getByText(longName)).toBeVisible();
  const title = page.getByRole('heading', { name: 'Tabular reviews' });
  await expect(title).toHaveCSS('font-size', '32px');
  await expect(title).toHaveCSS('font-weight', '400');
  expect(
    await title.evaluate((node) => getComputedStyle(node).fontFamily),
  ).toContain('Garamond');
  expect(
    await page.locator('html').evaluate((node) => node.scrollWidth),
  ).toBeLessThanOrEqual(1440);
  const nameBox = await page.getByText(longName).first().boundingBox();
  expect(nameBox?.width ?? 0).toBeGreaterThan(100);

  await page.setViewportSize({ width: 768, height: 900 });
  await expect(page.locator('table')).toHaveAttribute('role', 'table');
  expect(
    await page.locator('html').evaluate((node) => node.scrollWidth),
  ).toBeLessThanOrEqual(768);

  await page.setViewportSize({ width: 767, height: 900 });
  await expect(page.locator('table')).toHaveAttribute('role', 'list');
  await expect(
    page.locator('[data-slot="data-mobile-row"]').first(),
  ).toBeVisible();
  expect(
    await page.locator('html').evaluate((node) => node.scrollWidth),
  ).toBeLessThanOrEqual(767);

  await page.setViewportSize({ width: 1440, height: 900 });
  for (const mode of ['light', 'dark'] as const) {
    await theme(page, mode);
    for (const label of ['Re-run needed', 'Running', 'Draft', 'Complete']) {
      const status = page.getByText(label, { exact: true }).first();
      await expect(status).toBeVisible();
      expect(
        await status.locator('svg[aria-hidden="true"]').count(),
      ).toBeGreaterThan(0);
    }
    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      axe.violations.filter((v) =>
        ['serious', 'critical'].includes(v.impact ?? ''),
      ),
      `${mode} axe`,
    ).toEqual([]);
  }

  const toneTokens = {
    processing: '--muted-foreground',
    success: '--lexon-success',
    warning: '--lexon-warning',
    attention: '--lexon-red-text',
    failed: '--lexon-red-text',
    stopped: '--muted-foreground',
    neutral: '--foreground',
  } as const;
  for (const mode of ['light', 'dark'] as const) {
    await theme(page, mode);
    const surfaces = ['--background', '--card', '--muted'];
    for (const [tone, foregroundToken] of Object.entries(toneTokens)) {
      const foreground = await token(page, foregroundToken);
      for (const surfaceToken of surfaces) {
        const ratio = contrast(foreground, await token(page, surfaceToken));
        expect(
          ratio,
          `${mode} ${tone} on ${surfaceToken}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  }
});
