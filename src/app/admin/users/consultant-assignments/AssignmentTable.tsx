'use client';

import { useState } from 'react';
import { Search } from 'lucide-react';

type Company = { id: string; name: string; code: string; assignedConsultantId: string };
type Consultant = { id: string; name: string; email: string; active: boolean };

export function AssignmentTable({ companies, consultants }: { companies: Company[]; consultants: Consultant[] }) {
  const [search, setSearch] = useState('');
  const [assignments, setAssignments] = useState<Record<string, string>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [messages, setMessages] = useState<Record<string, { text: string; error: boolean }>>({});
  const consultantsById = new Map(consultants.map((consultant) => [consultant.id, consultant]));
  const options = consultants.filter((consultant) => consultant.active);
  const query = search.trim().toLowerCase();
  const visibleCompanies = companies.filter((company) => {
    const assigned = consultantsById.get(assignments[company.id] ?? company.assignedConsultantId);
    return [company.name, company.code, assigned?.name, assigned?.email].some((value) => value?.toLowerCase().includes(query));
  });

  async function save(company: Company, consultantId: string) {
    setSaving((current) => ({ ...current, [company.id]: true }));
    setMessages((current) => ({ ...current, [company.id]: { text: '', error: false } }));
    try {
      const response = await fetch(`/api/client-groups/${encodeURIComponent(company.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignedConsultantId: consultantId }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Unable to save assignment.');
      setAssignments((current) => ({ ...current, [company.id]: consultantId }));
      setMessages((current) => ({ ...current, [company.id]: { text: 'Assignment saved', error: false } }));
    } catch (error) {
      setMessages((current) => ({ ...current, [company.id]: { text: error instanceof Error ? error.message : 'Unable to save assignment.', error: true } }));
    } finally {
      setSaving((current) => ({ ...current, [company.id]: false }));
    }
  }

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <span className="text-sm font-medium text-slate-600 dark:text-slate-400">{visibleCompanies.length} of {companies.length} client companies</span>
        <label className="relative w-full sm:w-72">
          <span className="sr-only">Search companies or consultants</span>
          <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)}
            placeholder="Search companies or consultants"
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white" />
        </label>
      </div>
      {visibleCompanies.length === 0 ? (
        <p className="border-t border-slate-200 p-5 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-400">
          {companies.length ? 'No companies match your search.' : 'No client companies have been created yet.'}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead className="border-y border-slate-200 bg-slate-50 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
              <tr>
                <th scope="col" className="px-4 py-3">Client company</th>
                <th scope="col" className="px-4 py-3">Assigned consultant</th>
                <th scope="col" className="px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {visibleCompanies.map((company) => {
                const assigned = assignments[company.id] ?? company.assignedConsultantId;
                const selected = drafts[company.id] ?? assigned;
                const message = messages[company.id];
                const unavailable = assigned && !consultantsById.get(assigned)?.active;
                return (
                  <tr key={company.id}>
                    <th scope="row" className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                      {company.name}
                      <span className="block text-xs font-normal text-slate-500 dark:text-slate-400">{company.code}</span>
                    </th>
                    <td className="px-4 py-3">
                      <select aria-label={`Assigned consultant for ${company.name}`} value={selected} disabled={saving[company.id]}
                        onChange={(event) => {
                          setDrafts((current) => ({ ...current, [company.id]: event.target.value }));
                          setMessages((current) => ({ ...current, [company.id]: { text: '', error: false } }));
                        }}
                        className="w-full max-w-sm rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white">
                        <option value="" disabled>Select a consultant</option>
                        {unavailable && <option value={assigned} disabled>{consultantsById.get(assigned)?.name || 'Unknown consultant'} (unavailable)</option>}
                        {options.map((consultant) => <option key={consultant.id} value={consultant.id}>{consultant.name} ({consultant.email})</option>)}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <button type="button" aria-label={`Save assignment for ${company.name}`}
                        disabled={saving[company.id] || !selected || selected === assigned}
                        onClick={() => void save(company, selected)}
                        className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white enabled:hover:bg-emerald-800 disabled:opacity-45">
                        {saving[company.id] ? 'Saving…' : 'Save'}
                      </button>
                      {message?.text && (
                        <p role={message.error ? 'alert' : 'status'} className={`mt-1 text-xs ${message.error ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-400'}`}>
                          {message.text}
                        </p>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
