import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { TabularReviewModule } from '../../src/modules/tabular-review/index.js';

it('exposes a Nest tabular review module skeleton', () => {
  expect(TabularReviewModule).toBeTypeOf('function');
  expect(Reflect.getMetadata('imports', TabularReviewModule)).toBeDefined();
});

it('keeps ExcelJS out of the tabular API module skeleton', () => {
  const directory = join(
    import.meta.dirname,
    '../../src/modules/tabular-review',
  );
  for (const file of readdirSync(directory)) {
    if (!file.endsWith('.ts')) continue;
    expect(readFileSync(join(directory, file), 'utf8')).not.toMatch(/exceljs/i);
  }
});
