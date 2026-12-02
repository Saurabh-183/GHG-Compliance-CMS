'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const links = [
  { href: '/admin/users', label: 'User Management' },
  { href: '/admin/users/consultant-assignments', label: 'Consultant Assignments' },
];

export function UsersNavigation() {
  const pathname = usePathname();

  return (
    <nav aria-label="Users and roles" className="mx-auto flex max-w-8xl flex-wrap gap-2 px-5 pt-5 sm:px-8 sm:pt-8">
      {links.map(({ href, label }) => (
        <Link key={href} href={href} aria-current={pathname === href ? 'page' : undefined}
          className={`rounded-lg border px-3 py-2 text-sm font-semibold transition-colors ${pathname === href
            ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300'
            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'}`}>
          {label}
        </Link>
      ))}
    </nav>
  );
}
