import { test, expect, vi } from 'vitest';
import { render } from './render';

vi.mock('next/navigation', () => ({
  usePathname: () => '/workspace',
  notFound: () => {
    throw new Error('not-found');
  },
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));

import OrganizationsPage from '../src/app/(workspace)/organizations/page';
import OrganizationPage from '../src/app/(workspace)/organizations/[orgId]/page';
import UnmatchedOrganizationPage from '../src/app/(workspace)/organizations/[orgId]/[...unmatched]/page';
import WorkspaceNotFound from '../src/app/(workspace)/not-found';
import RootNotFound from '../src/app/not-found';
import UnmatchedWorkspacePage from '../src/app/(workspace)/workspace/[...unmatched]/page';
import UnmatchedPlatformPage from '../src/app/(workspace)/platform/[...unmatched]/page';
import UnmatchedOnboardingPage from '../src/app/(workspace)/onboarding/[...unmatched]/page';
import RootError from '../src/app/error';
import WorkspaceError from '../src/app/(workspace)/error';
import AuthLayout from '../src/app/(auth)/layout';

test('retired organization index routes redirect to workspace settings while nested unknown paths call notFound', async () => {
  expect(() => OrganizationsPage()).toThrow(
    'redirect:/workspace?settings=members',
  );
  expect(() => OrganizationPage()).toThrow(
    'redirect:/workspace?settings=members',
  );
  expect(() => UnmatchedOrganizationPage()).toThrow('not-found');
});

test('each retained shell-prefix catch-all uses the shell not-found boundary', () => {
  expect(() => UnmatchedWorkspacePage()).toThrow('not-found');
  expect(() => UnmatchedPlatformPage()).toThrow('not-found');
  expect(() => UnmatchedOnboardingPage()).toThrow('not-found');
});

test('workspace not-found UI fits inside the shell main and offers a workspace link', async () => {
  const view = await render(<WorkspaceNotFound />);
  expect(view.container.querySelectorAll('main')).toHaveLength(0);
  expect(view.container.querySelectorAll('h1')).toHaveLength(1);
  expect(view.container.querySelector('a[href="/workspace"]')).not.toBeNull();
  await view.unmount();
});

test('root not-found UI stays generic and links home', async () => {
  const view = await render(<RootNotFound />);
  expect(view.container.querySelectorAll('main')).toHaveLength(1);
  expect(view.container.querySelectorAll('h1')).toHaveLength(1);
  expect(view.container.textContent).not.toContain('internal');
  expect(view.container.querySelector('a[href="/workspace"]')).not.toBeNull();
  expect(view.container.querySelector('a[href="#main"]')).not.toBeNull();
  expect(view.container.querySelector('main')?.getAttribute('tabindex')).toBe(
    '-1',
  );
  await view.unmount();
});

test('error boundaries show safe copy and retry without rendering error details', async () => {
  const retry = vi.fn();
  const unsafe = new Error('sensitive backend response');
  const root = await render(<RootError error={unsafe} retry={retry} />);
  expect(root.container.textContent).not.toContain(unsafe.message);
  expect(root.container.querySelectorAll('main')).toHaveLength(1);
  expect(root.container.querySelector('a[href="#main"]')).not.toBeNull();
  expect(root.container.querySelector('main')?.getAttribute('tabindex')).toBe(
    '-1',
  );
  await root.unmount();
  const workspace = await render(
    <WorkspaceError error={unsafe} retry={retry} />,
  );
  expect(workspace.container.textContent).not.toContain(unsafe.message);
  expect(workspace.container.querySelectorAll('main')).toHaveLength(0);
  expect(
    workspace.container.querySelector('a[href="/workspace"]'),
  ).not.toBeNull();
  await workspace.unmount();
});

test('auth layout includes a visible-on-focus skip link to its focusable main', async () => {
  const view = await render(
    <AuthLayout>
      <h1>Sign in</h1>
    </AuthLayout>,
  );
  const link = view.container.querySelector('a[href="#main"]');
  const main = view.container.querySelector('main');
  expect(link).not.toBeNull();
  expect(link?.className).toContain('focus:not-sr-only');
  expect(link?.className).toContain('min-h-11');
  expect(main?.id).toBe('main');
  expect(main?.getAttribute('tabindex')).toBe('-1');
  await view.unmount();
});

test('every status route renders the shared StatusPage', async () => {
  const retry = vi.fn();
  for (const element of [
    <WorkspaceNotFound key="workspace-not-found" />,
    <RootNotFound key="root-not-found" />,
    <WorkspaceError
      key="workspace-error"
      error={new Error('x')}
      retry={retry}
    />,
    <RootError key="root-error" error={new Error('x')} retry={retry} />,
  ]) {
    const view = await render(element);
    expect(
      view.container.querySelector('[data-slot="status-page"]'),
    ).not.toBeNull();
    expect(view.container.querySelectorAll('h1')).toHaveLength(1);
    await view.unmount();
  }
});

test('page and error titles use the serif heading treatment without the retired size variable', async () => {
  const retry = vi.fn();
  for (const element of [
    <WorkspaceNotFound key="workspace-not-found" />,
    <RootNotFound key="root-not-found" />,
    <RootError key="root-error" error={new Error('x')} retry={retry} />,
  ]) {
    const view = await render(element);
    const heading = view.container.querySelector('h1');
    expect(heading?.className).toContain('font-serif');
    expect(heading?.className).toContain('text-[32px]');
    expect(heading?.className).toContain('font-normal');
    expect(heading?.className).not.toContain('--font-size-heading');
    await view.unmount();
  }
});

test('the workspace error page flags the body so the sidebar drops its active highlight', async () => {
  const { default: WorkspaceError } =
    await import('../src/app/(workspace)/error');
  const view = await render(
    <WorkspaceError error={new Error('x')} retry={() => {}} />,
  );
  expect(document.body.hasAttribute('data-workspace-error')).toBe(true);
  await view.unmount();
  expect(document.body.hasAttribute('data-workspace-error')).toBe(false);
});
