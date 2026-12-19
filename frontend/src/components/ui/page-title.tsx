import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export const PAGE_TITLE_CLASS = {
  page: 'min-w-0 font-serif text-[32px] leading-[normal] font-normal tracking-[-0.005em]',
  record:
    'min-w-0 font-serif text-[26px] leading-[1.15] font-normal tracking-[-0.005em] md:text-[30px]',
} as const;

export function PageTitle({
  variant = 'page',
  className,
  ...props
}: ComponentProps<'h1'> & { variant?: keyof typeof PAGE_TITLE_CLASS }) {
  return (
    <h1
      data-slot="page-title"
      data-variant={variant}
      className={cn(PAGE_TITLE_CLASS[variant], className)}
      {...props}
    />
  );
}
