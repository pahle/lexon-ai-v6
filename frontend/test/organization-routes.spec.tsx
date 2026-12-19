import { expect, test } from 'vitest';
import OrganizationsPage from '../src/app/(workspace)/organizations/page';
import OrganizationIndexPage from '../src/app/(workspace)/organizations/[orgId]/page';

function redirectPath(run: () => unknown) {
  try {
    run();
  } catch (error) {
    const digest = (error as { digest?: unknown }).digest;
    if (typeof digest === 'string' && digest.startsWith('NEXT_REDIRECT;'))
      return digest.split(';')[2];
    throw error;
  }
  throw new Error('Expected a redirect');
}

test('retired organization collection redirects to organization settings', () => {
  expect(redirectPath(() => OrganizationsPage())).toBe(
    '/workspace?settings=members',
  );
});

test('retired organization index redirects to organization settings', () => {
  expect(redirectPath(() => OrganizationIndexPage())).toBe(
    '/workspace?settings=members',
  );
});
