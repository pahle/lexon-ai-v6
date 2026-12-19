import { expect, test } from 'vitest';
import globalsCss from '../src/app/globals.css?raw';

test('semantic status and verification tokens exist in light and dark themes', () => {
  for (const token of [
    '--lexon-status-success',
    '--lexon-status-warning',
    '--lexon-status-danger',
    '--lexon-verification-verified',
    '--lexon-verification-review',
    '--lexon-verification-unverified',
  ]) {
    expect(globalsCss).toContain(
      `--color${token.replace('--lexon', '-lexon')}: var(${token})`,
    );
    expect(
      globalsCss.match(new RegExp(token.replaceAll('-', '\\-'), 'g'))?.length,
    ).toBeGreaterThanOrEqual(3);
  }
});
