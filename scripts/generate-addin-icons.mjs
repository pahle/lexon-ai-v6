// Generates the Word add-in ribbon icons (16/32/80 px PNG) from the brand
// monogram, following the same canvas pipeline as generate-brand-icons.mjs.
// Outputs are committed under word-add-in/public/.
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const monogram = readFileSync(
  resolve(
    root,
    'docs/brand/lexon-2026-v4.1/logo/LEXON-monogram-micro-seal.svg',
  ),
  'utf8',
);
const target = resolve(root, 'word-add-in/public');
const PADDING = 0.12;

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
async function render(size) {
  const base64 = await page.evaluate(
    async ({ svg, size, padding }) => {
      const image = new Image();
      image.src = `data:image/svg+xml;base64,${btoa(svg)}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext('2d');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, size, size);
      const inner = Math.round(size * (1 - 2 * padding));
      const offset = Math.round((size - inner) / 2);
      context.drawImage(image, offset, offset, inner, inner);
      return canvas.toDataURL('image/png').split(',')[1];
    },
    { svg: monogram, size, padding: PADDING },
  );
  return Buffer.from(base64, 'base64');
}
try {
  for (const size of [16, 32, 80]) {
    writeFileSync(resolve(target, `icon-${size}.png`), await render(size));
    console.log(`generated icon-${size}.png`);
  }
} finally {
  await browser.close();
}
