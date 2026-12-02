'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { UserRole } from '@/types';

type Account = { _id: string; name: string; email: string; role: UserRole; status?: string };

export function AdminAccounts() {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [error, setError] = useState(false);
  const [search, setSearch] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setError(false);
      try {
        const response = await fetch('/api/admin/users', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Unable to load user accounts.');
        const { data } = await response.json() as { data: Account[] };
        if (!controller.signal.aborted) setAccounts(data);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt]);

  const query = search.trim().toLowerCase();
  const matches = (accounts || []).filter(({ name, email, role }) =>
    [name, email, role].some((value) => value.toLowerCase().includes(query))
  );

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/60">
      <div className="flex flex-wrap items-center justify-between gap-3 p-5">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">User accounts{accounts && ` (${accounts.length})`}</h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Login accounts for clients, consultants, and admins.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <input type="search" aria-label="Search user accounts" placeholder="Search name, email, or role" value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white" />
          <Link href="/admin/users" className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:border-slate-700 dark:text-emerald-300 dark:hover:bg-slate-800">
            Manage users
          </Link>
        </div>
      </div>
      {error ? (
        <div role="alert" className="flex items-center gap-3 border-t border-slate-200 p-5 text-sm text-rose-700 dark:border-slate-800 dark:text-rose-300">
          Unable to load user accounts.
          <button type="button" className="font-semibold underline" onClick={() => setAttempt((value) => value + 1)}>Retry</button>
        </div>
      ) : !accounts || !matches.length ? (
        <p role="status" className="border-t border-slate-200 p-5 text-sm text-slate-500 dark:border-slate-800 dark:text-slate-400">
          {!accounts ? 'Loading user accounts…' : accounts.length ? 'No accounts match your search.' : 'No user accounts found.'}
        </p>
      ) : (
        <div className="max-h-[28rem] overflow-auto" tabIndex={0} role="region" aria-label="User accounts table">
          <table className="w-full min-w-[34rem] text-left text-sm text-slate-700 dark:text-slate-200">
            <thead className="sticky top-0 bg-slate-100 text-xs dark:bg-slate-800">
              <tr>
                <th scope="col" className="px-5 py-3">User</th>
                <th scope="col" className="px-5 py-3">Role</th>
                <th scope="col" className="px-5 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {matches.map(({ _id, name, email, role, status }) => (
                <tr key={_id}>
                  <th scope="row" className="px-5 py-3 font-medium">
                    {name}
                    <span className="block text-xs font-normal text-slate-500 dark:text-slate-400">{email}</span>
                  </th>
                  <td className="px-5 py-3">{role}</td>
                  <td className="px-5 py-3">{status || 'ACTIVE'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
