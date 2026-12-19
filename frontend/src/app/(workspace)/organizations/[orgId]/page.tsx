import { redirect } from 'next/navigation';

export default function OrganizationIndexPage(): never {
  redirect('/workspace?settings=members');
}

export const metadata = {
  title: 'Organization | Lexon',
  description: 'Organization management has moved to workspace settings.',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};
