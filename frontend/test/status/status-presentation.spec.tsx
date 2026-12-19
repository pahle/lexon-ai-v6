import { act } from 'react';
import { TriangleAlertIcon } from 'lucide-react';
import { afterEach, expect, test } from 'vitest';
import {
  STATUS_TONES,
  StatusBadge,
  StatusDot,
  type StatusTone,
} from '../../src/components/status/status-presentation';
import {
  OnOffDot,
  StatusBadge as DataViewStatusBadge,
} from '../../src/components/data-views';
import { Badge } from '../../src/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../src/components/ui/dropdown-menu';
import { QuotaNotice } from '../../src/lib/quota-events';
import { render, settle } from '../render';

afterEach(() => {
  document.body.innerHTML = '';
});

const paletteClass =
  /(?:^|\s)(?:text|bg|border|ring|fill|stroke)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-\d/;

const toneCases: Array<[StatusTone, string]> = [
  ['processing', 'text-muted-foreground'],
  ['success', 'text-lexon-success'],
  ['warning', 'text-lexon-warning'],
  ['attention', 'text-lexon-red-text'],
  ['failed', 'text-lexon-red-text'],
  ['stopped', 'text-muted-foreground'],
  ['neutral', 'text-foreground'],
];

test('every status tone renders a visible label, token color, and decorative icon except neutral', async () => {
  expect(Object.keys(STATUS_TONES).sort()).toEqual(
    toneCases.map(([tone]) => tone).sort(),
  );

  for (const [tone, tokenClass] of toneCases) {
    const view = await render(
      <StatusBadge tone={tone} label={`${tone} label`} />,
    );
    const badge = view.container.querySelector('[data-slot="badge"]');
    expect(badge?.textContent).toContain(`${tone} label`);
    expect(badge?.getAttribute('data-tone')).toBe(tone);
    expect(badge?.className).toContain(tokenClass);
    expect(badge?.className).not.toMatch(paletteClass);
    expect(badge?.className).not.toMatch(/#[0-9a-fA-F]{3,8}/);
    const icon = badge?.querySelector('svg');
    if (tone === 'neutral') expect(icon).toBeNull();
    else expect(icon?.getAttribute('aria-hidden')).toBe('true');
    await view.unmount();
  }
});

test('status dots render their label and a decorative token-colored dot', async () => {
  const view = await render(<StatusDot tone="success" label="Ready" />);
  const dot = view.container.querySelector('[data-slot="status-dot"]');
  expect(dot?.textContent).toContain('Ready');
  expect(dot?.className).toContain('text-lexon-success');
  const mark = dot?.querySelector('[data-slot="status-dot-mark"]');
  expect(mark?.getAttribute('aria-hidden')).toBe('true');
  expect(mark?.className).toContain('bg-lexon-success');
  expect(dot?.className).not.toMatch(paletteClass);
});

test('data-view status cells use the canonical status presentation', async () => {
  const badge = await render(
    <DataViewStatusBadge tone="warning">Needs review</DataViewStatusBadge>,
  );
  const badgeEl = badge.container.querySelector('[data-tone]');
  expect(badgeEl?.getAttribute('data-tone')).toBe('warning');
  expect(badgeEl?.textContent).toContain('Needs review');
  expect(badgeEl?.className).toContain('text-lexon-warning');
  expect(badgeEl?.querySelector('svg')?.getAttribute('aria-hidden')).toBe(
    'true',
  );
  await badge.unmount();

  const dot = await render(<OnOffDot on />);
  const dotEl = dot.container.querySelector('[data-slot="status-dot"]');
  expect(dotEl?.textContent).toContain('On');
  expect(dotEl?.className).toContain('text-lexon-success');
  await dot.unmount();

  const rich = await render(
    <DataViewStatusBadge tone="warning">
      <span className="inline-flex items-center gap-1">
        <TriangleAlertIcon aria-hidden="true" />
        Re-run needed
      </span>
    </DataViewStatusBadge>,
  );
  const richEl = rich.container.querySelector('[data-tone]');
  expect(richEl?.textContent).toContain('Re-run needed');
  expect(richEl?.querySelectorAll('svg')).toHaveLength(1);
});

test('the destructive Badge variant uses Lexon red-text and tint tokens', async () => {
  const view = await render(<Badge variant="destructive">Flagged</Badge>);
  const badge = view.container.querySelector('[data-slot="badge"]');
  expect(badge?.className).toContain('text-lexon-red-text');
  expect(badge?.className).toContain('bg-lexon-tint');
  expect(badge?.className).not.toContain('dark:text-[#f77a81]');
  expect(badge?.className).not.toMatch(/#[0-9a-fA-F]{3,8}/);
});

test('the destructive DropdownMenuItem variant uses Lexon red-text tokens', async () => {
  const view = await render(
    <DropdownMenu>
      <DropdownMenuTrigger>Open</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem variant="destructive">Delete</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>,
  );
  await act(async () => view.container.querySelector('button')!.click());
  await settle();
  const item = document.body.querySelector('[role="menuitem"]');
  expect(item?.className).toContain(
    'data-[variant=destructive]:text-lexon-red-text',
  );
  expect(item?.className).not.toContain(
    'data-[variant=destructive]:text-destructive',
  );
});

test('the quota warning uses Lexon warning tokens rather than amber palette utilities', async () => {
  const view = await render(
    <QuotaNotice
      organizationName="Hukum Nusantara"
      state={{
        kind: 'warning',
        admission: {
          state: 'warning',
          usageCredits: '8.000000',
          monthlyCreditLimit: '10.000000',
          ratioBasisPoints: 8000,
          thresholdBasisPoints: 8000,
        },
      }}
    />,
  );
  const notice = view.container.querySelector('[role="status"]');
  expect(notice?.className).toContain('text-lexon-warning');
  expect(notice?.className).toContain('border-lexon-warning/30');
  expect(notice?.className).not.toMatch(/amber-\d/);
});
