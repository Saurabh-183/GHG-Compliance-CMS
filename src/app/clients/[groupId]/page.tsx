'use client';

import React, { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { IClientGroup, IFacility } from '@/types';
import {
  Building2,
  MapPin,
  Users,
  ArrowRight,
  ChevronRight,
  Search,
  Factory,
  ShieldCheck,
  FileSpreadsheet,
} from 'lucide-react';
import { CarbonCrunchLoader } from '@/components/common/CarbonCrunchLoader';
import { useAuth } from '@/context/AuthContext';
import { notify } from '@/lib/notify';
import { getCurrentFinancialYear, normalizeFinancialYearPeriod } from '@/lib/financialYears';

export default function ClientGroupDetailPage() {
  const params = useParams();
  const router = useRouter();
  const { currentRole, currentUser } = useAuth();
  const isAdmin = currentRole === 'ADMIN' || currentUser?.role === 'ADMIN';
  const groupId = params.groupId as string;
  const [group, setGroup] = useState<(IClientGroup & { facilities?: IFacility[] }) | null>(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [consultants, setConsultants] = useState<Array<{ _id: string; name: string }>>([]);
  const [selectedConsultant, setSelectedConsultant] = useState('');
  const [savingConsultant, setSavingConsultant] = useState(false);
  const [period] = useState(getCurrentFinancialYear());
  const [applicabilityRecords, setApplicabilityRecords] = useState<Array<{
    facilityId: string; complianceType: string; period: string; isApplicable: boolean;
  }>>([]);

  useEffect(() => {
    async function loadGroup() {
      try {
        const res = await fetch(`/api/client-groups/${groupId}`, {
          credentials: 'include',
          cache: 'no-store',
        });
        if (res.ok) {
          const data = (await res.json()) as { data: IClientGroup & { facilities?: IFacility[] } };
          if (data.data) {
            setGroup(data.data);
            setSelectedConsultant(data.data.assignedConsultantId || '');
            return;
          }
        }
        setGroup(null);
      } catch (e) {
        console.warn('Error fetching client group:', e);
        setGroup(null);
      } finally {
        setLoading(false);
      }
    }
    if (groupId) loadGroup();
  }, [groupId]);

  useEffect(() => {
    if (!isAdmin) return;
    const controller = new AbortController();
    fetch('/api/admin/users', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Unable to load consultants.');
        const payload = await response.json();
        if (!controller.signal.aborted) setConsultants(payload.data.filter((user: { role: string; status: string }) =>
          user.role === 'CONSULTANT' && !['DISABLED', 'LOCKED'].includes(user.status)));
      })
      .catch(() => { if (!controller.signal.aborted) notify.error('Unable to load consultants.'); });
    return () => controller.abort();
  }, [isAdmin]);

  async function saveConsultant(event: React.FormEvent) {
    event.preventDefault();
    if (!group || !selectedConsultant || savingConsultant) return;
    setSavingConsultant(true);
    try {
      const response = await fetch(`/api/client-groups/${encodeURIComponent(group._id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignedConsultantId: selectedConsultant }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Unable to update assignment.');
      const name = consultants.find((consultant) => consultant._id === selectedConsultant)?.name;
      setGroup((current) => current && { ...current, assignedConsultantId: selectedConsultant, assignedConsultantName: name });
      notify.success('Consultant assignment updated.');
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Unable to update assignment.');
    } finally {
      setSavingConsultant(false);
    }
  }

  async function deleteDirectoryEntry(facility?: IFacility) {
    if (!group || deleting) return;
    const message = facility
      ? `Permanently delete ${facility.name} and its compliance records?`
      : `Permanently delete ${group.name}, all its facilities and compliance records, and its client login accounts?`;
    if (!window.confirm(message)) return;

    setDeleting(true);
    try {
      const endpoint = facility
        ? `/api/facilities/${encodeURIComponent(facility._id)}`
        : `/api/client-groups/${encodeURIComponent(group._id)}`;
      const response = await fetch(endpoint, { method: 'DELETE' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Deletion failed.');

      notify.success(facility ? 'Facility deleted.' : 'Client company deleted.');
      if (facility) {
        setGroup((current) => current && ({
          ...current,
          facilities: current.facilities?.filter((entry) => entry._id !== facility._id),
        }));
      } else {
        router.replace('/clients');
      }
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Deletion failed.');
    } finally {
      setDeleting(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    fetch('/api/compliance-applicability', { credentials: 'include', cache: 'no-store' })
      .then(async (response) => {
        const json = await response.json();
        if (!response.ok) throw new Error(json.error || 'Unable to load facility compliance settings.');
        if (!cancelled) setApplicabilityRecords(Array.isArray(json.data) ? json.data : []);
      })
      .catch((error) => {
        console.error('Unable to load client group compliance applicability:', error);
        if (!cancelled) setApplicabilityRecords([]);
      });
    return () => { cancelled = true; };
  }, [groupId]);

  if (loading) {
    return <CarbonCrunchLoader message="Loading Company & Operating Facilities..." />;
  }

  if (!group) {
    return (
      <div className="max-w-8xl mx-auto px-4 py-16 text-center text-slate-500">
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">Client Group Not Found</h2>
        <Link href="/clients" className="mt-4 inline-block text-[#17365D] dark:text-emerald-400 hover:underline text-xs">
          Return to Clients list
        </Link>
      </div>
    );
  }

  const allFacilities = group.facilities || [];
  const facilityIds = new Set(allFacilities.map((facility) => facility.facilityId.toUpperCase()));
  const activeFrameworks = Array.from(new Set(
    applicabilityRecords
      .filter((record) =>
        facilityIds.has(record.facilityId.toUpperCase()) &&
        record.isApplicable &&
        normalizeFinancialYearPeriod(record.period) === period
      )
      .map((record) => record.complianceType)
  ));
  const frameworksForFacility = (facilityId: string) => Array.from(new Set(
    applicabilityRecords
      .filter((record) =>
        record.facilityId.toUpperCase() === facilityId.toUpperCase() &&
        record.isApplicable &&
        normalizeFinancialYearPeriod(record.period) === period
      )
      .map((record) => record.complianceType)
  ));

  const filteredFacilities = allFacilities.filter((f) => {
    const q = search.toLowerCase();
    return (
      f.name.toLowerCase().includes(q) ||
      f.facilityId.toLowerCase().includes(q) ||
      f.location.toLowerCase().includes(q) ||
      f.category.toLowerCase().includes(q)
    );
  });

  return (
    <div className="max-w-8xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 ">
        <Link href="/clients" className="hover:text-[#17365D] dark:hover:text-emerald-400">
          Clients & Units
        </Link>
        <ChevronRight className="w-3.5 h-3.5  " />
        <span className="text-slate-900  dark:text-white font-semibold">{group.name}</span>
        {isAdmin && (
          <button type="button" disabled={deleting} onClick={() => void deleteDirectoryEntry()}
            className="ml-auto rounded-lg border border-rose-300 px-3 py-2 font-semibold text-rose-700 disabled:opacity-50 dark:text-rose-300">
            Delete client company
          </button>
        )}
      </div>

      {/* Group Header Card */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 sm:p-8 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="flex items-start gap-4">
            <div className="w-16 h-16 rounded-md bg-[#EAF1F8] dark:bg-slate-800 border border-[#D5DCE5] dark:border-slate-700 flex items-center justify-center text-[#17365D] dark:text-emerald-400 shadow-2xs shrink-0">
              <Building2 className="w-8 h-8 text-[#17365D] dark:text-emerald-400" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{group.name}</h1>
                <span className="px-2 py-0.5 rounded text-xs font-mono font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                  {group.code}
                </span>
                <span className="px-2 py-0.5 rounded-md text-xs font-bold bg-[#EAF1F8] dark:bg-emerald-950/60 text-slate-800 dark:text-emerald-300 border border-[#D5DCE5] dark:border-emerald-800/60">
                  Client Conglomerate
                </span>
              </div>
              <p className="text-xs    dark:text-slate-300 mt-1">{group.industry}</p>
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 dark:text-slate-400 mt-3">
                <span className="flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5  " />
                  {group.headquarters}
                </span>
                <span className="flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5  " />
                  Compliance Lead: <strong className="text-slate-700 dark:text-slate-300">{group.contactPerson?.name}</strong> ({group.contactPerson?.email})
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-4 bg-[#F7F9FB] dark:bg-slate-950/60 p-4 rounded-md border border-slate-200 dark:border-slate-800 shrink-0">
            <div className="text-center px-2">
              <div className="text-2xl font-bold text-[#17365D] dark:text-white">{allFacilities.length}</div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 uppercase tracking-wider font-semibold">Facilities</div>
            </div>
            <div className="h-8 w-px bg-slate-300 dark:bg-slate-800"></div>
            <div className="text-center px-2">
              <div className="text-2xl font-bold text-[#237347] dark:text-emerald-400">
                {activeFrameworks.length} Active
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 uppercase tracking-wider font-semibold">Frameworks</div>
            </div>
          </div>
        </div>
        {isAdmin && (
          <form onSubmit={saveConsultant} className="mt-5 flex flex-wrap items-end gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
            <label className="grid gap-1 text-xs font-semibold text-slate-700 dark:text-slate-200">
              Assigned consultant
              <select
                value={selectedConsultant}
                onChange={(event) => setSelectedConsultant(event.target.value)}
                required
                className="min-w-48 rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="" disabled>Select a consultant</option>
                {consultants.map((consultant) => <option key={consultant._id} value={consultant._id}>{consultant.name}</option>)}
              </select>
            </label>
            <button type="submit" disabled={savingConsultant || !selectedConsultant || selectedConsultant === group.assignedConsultantId}
              className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
              {savingConsultant ? 'Saving…' : 'Save assignment'}
            </button>
          </form>
        )}
      </div>


      {/* Facilities Section Header & Search */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Factory className="w-5 h-5 text-[#17365D] dark:text-emerald-400" />
              Operating Facilities & Designated Consumers ({allFacilities.length} Units)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Select any operating facility to inspect its statutory compliance matrix, GHG returns, and evidence vault.
            </p>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-2.5  " />
            <input
              type="text"
              placeholder={`Search ${allFacilities.length} facilities...`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 pr-4 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900   dark:text-white placeholder:  focus:outline-none focus:border-[#17365D] dark:focus:border-emerald-500 w-64 shadow-2xs"
            />
          </div>
        </div>

        {/* Facilities Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredFacilities.map((facility) => (
            <div
              key={facility._id || facility.facilityId}
              className="rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 shadow-sm hover:shadow-md hover:border-[#17365D]/40 dark:hover:border-emerald-500/40 transition-all flex flex-col justify-between"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-[#EAF1F8] dark:bg-slate-800 text-[#17365D] dark:text-slate-300 border border-[#D5DCE5] dark:border-slate-700 truncate max-w-50"
                    title={facility.facilityId}
                  >
                    {facility.facilityId}
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[#E7F3EB] dark:bg-emerald-500/10 text-[#237347] dark:text-emerald-400 border border-[#237347]/20 shrink-0">
                    Active Facility
                  </span>
                </div>

                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white leading-snug">{facility.name}</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{facility.category}</p>
                </div>

                <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 text-[11px] text-slate-500 dark:text-slate-400 space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <MapPin className="w-3 h-3   shrink-0" />
                    <span className="truncate">{facility.location}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <ShieldCheck className="w-3 h-3 text-[#237347] dark:text-emerald-400 shrink-0" />
                    <span>Assigned consultant <strong className="text-slate-700 dark:text-slate-300">{group.assignedConsultantName || 'Unassigned'}</strong></span>
                  </div>
                  <div className="flex items-center gap-1.5 pt-0.5">
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 font-medium">Frameworks for {period}:</span>
                    <div className="flex flex-wrap gap-1">
                      {frameworksForFacility(facility.facilityId).length ? frameworksForFacility(facility.facilityId).map((fw) => (
                        <span
                          key={fw}
                          title={`${fw}: Admin-approved for ${period}`}
                          className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 shadow-2xs"
                        >
                          {fw}
                        </span>
                      )) : (
                        <span className="text-[9px] text-slate-400">None assigned</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-5 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
                <Link
                  href={`/facilities/${facility.facilityId}`}
                  className="w-full inline-flex items-center justify-between px-3 py-2 rounded-lg bg-[#17365D] hover:bg-[#102947] dark:bg-emerald-700 dark:hover:bg-emerald-800 text-xs font-semibold shadow-xs transition-colors group"
                  style={{ color: '#FFFFFF' }}
                >
                  <span className="flex items-center gap-1.5 text-white! font-medium" style={{ color: '#FFFFFF' }}>
                    <FileSpreadsheet className="w-3.5 h-3.5 text-white! shrink-0" style={{ color: '#FFFFFF' }} />
                    <span className="text-white! font-semibold" style={{ color: '#FFFFFF' }}>Open Compliance Matrix</span>
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-white! group-hover:translate-x-1 transition-transform shrink-0" style={{ color: '#FFFFFF' }} />
                </Link>
                {isAdmin && (
                  <button type="button" disabled={deleting} onClick={() => void deleteDirectoryEntry(facility)}
                    aria-label={`Delete facility ${facility.name}`}
                    className="rounded-lg border border-rose-300 px-3 py-2 text-xs font-semibold text-rose-700 disabled:opacity-50 dark:text-rose-300">
                    Delete facility
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {filteredFacilities.length === 0 && (
          <div className="text-center py-12 text-xs  ">
            No facilities match &quot;{search}&quot;. Try a different search term.
          </div>
        )}
      </div>
    </div>
  );
}
