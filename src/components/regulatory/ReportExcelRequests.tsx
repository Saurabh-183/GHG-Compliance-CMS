'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Download, FileSpreadsheet, Upload, CheckCircle2, RotateCcw, Send, Clock3 } from 'lucide-react';
import { notify } from '@/lib/notify';
import { useAuth } from '@/context/AuthContext';

type ExcelVersion = {
  version: number; kind: string; fileName: string; fileUrl: string;
  stagedFileId?: string; folderUrl?: string;
  uploadedByName: string; uploadedAt: string; comment?: string;
};
type ExcelRequest = {
  _id: string; reportTitle: string; title: string; description: string; templateType: string;
  status: 'AWAITING_CLIENT' | 'SUBMITTED' | 'CHANGES_REQUESTED' | 'APPROVED';
  rejectionReason?: string; dueDate?: string; currentVersion: number;
  versions: ExcelVersion[]; createdByName: string; createdAt: string;
};

const statusText: Record<ExcelRequest['status'], { consultant: string; client: string }> = {
  AWAITING_CLIENT: { consultant: 'Request sent to client', client: 'Workbook submission required' },
  SUBMITTED: { consultant: 'Client submitted · Review required', client: 'Submitted · Awaiting consultant review' },
  CHANGES_REQUESTED: { consultant: 'Returned · Awaiting resubmission', client: 'Changes requested · Resubmit workbook' },
  APPROVED: { consultant: 'Approved', client: 'Approved' },
};

function workbookUrl(requestId: string, version: ExcelVersion) {
  return version.stagedFileId
    ? `/api/report-excel-requests/${requestId}/workbook/${version.version}`
    : version.fileUrl;
}

export function ReportExcelRequests({ assessmentId, framework, period }: {
  assessmentId: string; framework?: string; period?: string;
}) {
  const { currentRole } = useAuth();
  const role = currentRole || '';
  const [rows, setRows] = useState<ExcelRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [reportTitle, setReportTitle] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [templateType, setTemplateType] = useState('TEMPLATE_1');
  const [dueDate, setDueDate] = useState('');
  const [consultantFile, setConsultantFile] = useState<File | null>(null);
  const [clientFiles, setClientFiles] = useState<Record<string, File | null>>({});
  const [comments, setComments] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const response = await fetch(`/api/report-excel-requests?assessmentId=${encodeURIComponent(assessmentId)}`, { credentials: 'include', cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Unable to load Excel requests.');
      setRows(payload.data || []);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Unable to load Excel requests.');
    } finally { setLoading(false); }
  }, [assessmentId]);

  useEffect(() => { void load(); }, [load]);

  const createRequest = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!reportTitle.trim() || !title.trim() || !description.trim()) {
      notify.error('Report title, request title and description are required.');
      return;
    }
    if (templateType === 'CUSTOM' && !consultantFile) {
      notify.error('Choose the Excel workbook you want to send.');
      return;
    }
    setBusy('create');
    try {
      const form = new FormData();
      form.set('assessmentId', assessmentId);
      form.set('reportTitle', reportTitle.trim());
      form.set('title', title.trim());
      form.set('description', description.trim());
      form.set('templateType', templateType);
      if (dueDate) form.set('dueDate', dueDate);
      if (consultantFile) form.set('file', consultantFile);
      const response = await fetch('/api/report-excel-requests', { method: 'POST', body: form, credentials: 'include' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Unable to send Excel request.');
      notify.success(payload.message || 'Excel request sent.');
      setReportTitle(''); setTitle(''); setDescription(''); setDueDate(''); setConsultantFile(null);
      await load();
    } catch (error) { notify.error(error instanceof Error ? error.message : 'Unable to send Excel request.'); }
    finally { setBusy(null); }
  };

  const submitWorkbook = async (row: ExcelRequest) => {
    const file = clientFiles[row._id];
    if (!file) { notify.error('Choose the completed Excel workbook first.'); return; }
    setBusy(row._id);
    try {
      const form = new FormData(); form.set('file', file); form.set('comment', comments[row._id] || '');
      const response = await fetch(`/api/report-excel-requests/${row._id}/submission`, { method: 'POST', body: form, credentials: 'include' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Unable to submit workbook.');
      notify.success(payload.message || 'Workbook submitted.');
      setClientFiles((old) => ({ ...old, [row._id]: null }));
      await load();
    } catch (error) { notify.error(error instanceof Error ? error.message : 'Unable to submit workbook.'); }
    finally { setBusy(null); }
  };

  const review = async (row: ExcelRequest, action: 'APPROVE' | 'REJECT') => {
    const reason = reasons[row._id] || '';
    if (action === 'REJECT' && reason.trim().length < 5) { notify.error('Enter a rejection reason (at least 5 characters).'); return; }
    setBusy(row._id);
    try {
      const response = await fetch(`/api/report-excel-requests/${row._id}/review`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, reason }), credentials: 'include',
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Unable to review workbook.');
      notify.success(payload.message || 'Review saved.');
      await load();
    } catch (error) { notify.error(error instanceof Error ? error.message : 'Unable to review workbook.'); }
    finally { setBusy(null); }
  };

  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white"><FileSpreadsheet className="h-5 w-5 text-emerald-600" /> Report Excel Requests</h2>
          {framework && period && (
            <p className="mt-1 text-xs text-slate-500">{framework} · {period} · Approved workbooks are saved in the {framework} folder under the client submissions destination.</p>
          )}
        </div>
        <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">{rows.length} request{rows.length === 1 ? '' : 's'}</span>
      </header>

      {role === 'CONSULTANT' && (
        <form onSubmit={createRequest} className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 p-4 dark:border-slate-700 md:grid-cols-2">
          <div className="md:col-span-2"><h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">Create Excel request</h3></div>
          <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">Report name
            <input value={reportTitle} onChange={(e) => setReportTitle(e.target.value)} placeholder="e.g. Annual Compliance Report" className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white" />
          </label>
          <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">Request title
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Excel data required for this report" className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white" />
          </label>
          <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">Excel source
            <select value={templateType} onChange={(e) => setTemplateType(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white">
              <option value="TEMPLATE_1">Predefined Excel Template 1</option>
              <option value="TEMPLATE_2">Predefined Excel Template 2</option>
              <option value="CUSTOM">Upload my own Excel workbook</option>
            </select>
          </label>
          {templateType === 'CUSTOM' && <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">Upload consultant workbook (.xlsx / .xls)
            <input type="file" accept=".xlsx,.xls" onChange={(e) => setConsultantFile(e.target.files?.[0] || null)} className="block w-full text-xs" />
          </label>}
          <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">Due date (optional)
            <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white" />
          </label>
          <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300 md:col-span-2">Description / instructions
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder="Explain what the client needs to complete and any reporting instructions." className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white" />
          </label>
          <div className="md:col-span-2"><button disabled={busy === 'create'} className="inline-flex items-center gap-2 rounded-md bg-emerald-700 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"><Send size={14} /> {busy === 'create' ? 'Sending…' : 'Send Excel request to client'}</button></div>
        </form>
      )}

      {loading ? <p className="py-6 text-center text-xs text-slate-500">Loading Excel requests…</p> : loadError ? (
        <p role="alert" className="rounded-lg border border-rose-200 p-4 text-sm text-rose-700 dark:border-rose-900 dark:text-rose-300">{loadError}</p>
      ) : rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 dark:border-slate-700">No Excel requests have been created for this framework and financial year.</p>
      ) : rows.map((row) => {
        const latest = row.versions?.[row.versions.length - 1];
        const canClientSubmit = role === 'CLIENT' && ['AWAITING_CLIENT', 'CHANGES_REQUESTED'].includes(row.status);
        const canConsultantReview = role === 'CONSULTANT' && row.status === 'SUBMITTED';
        const downloadLabel = canClientSubmit
          ? row.status === 'CHANGES_REQUESTED' ? 'Download workbook to revise' : 'Download Excel to fill'
          : latest?.kind === 'CONSULTANT_TEMPLATE' ? 'Download sent template' : 'Download submitted workbook';
        return <article key={row._id} className="space-y-3 rounded-lg border border-slate-200 p-4 dark:border-slate-700">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h3 className="text-sm font-bold text-slate-900 dark:text-white">{row.title}</h3><p className="mt-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">{row.reportTitle}</p><p className="mt-1 whitespace-pre-wrap text-xs text-slate-600 dark:text-slate-300">{row.description}</p></div>
            <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${row.status === 'APPROVED' ? 'bg-emerald-100 text-emerald-800' : row.status === 'CHANGES_REQUESTED' ? 'bg-rose-100 text-rose-800' : row.status === 'SUBMITTED' ? 'bg-blue-100 text-blue-800' : 'bg-amber-100 text-amber-800'}`}>{statusText[row.status][role === 'CLIENT' ? 'client' : 'consultant']}</span>
          </div>
          {row.rejectionReason && <div className="rounded-md border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200"><strong>Rejection reason:</strong> {row.rejectionReason}</div>}
          <div className="flex flex-wrap items-center gap-3 text-xs">
            {latest && <a href={workbookUrl(row._id, latest)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 hover:underline dark:text-emerald-400"><Download size={14} /> {downloadLabel}</a>}
            {role === 'CONSULTANT' && row.status === 'APPROVED' && latest?.folderUrl && (
              <a href={latest.folderUrl} target="_blank" rel="noreferrer" className="font-semibold text-emerald-700 hover:underline dark:text-emerald-400">Open Drive folder</a>
            )}
            <span className="inline-flex items-center gap-1 text-slate-500"><Clock3 size={13} /> {row.currentVersion} version(s)</span>
          </div>
          {canClientSubmit && <div className="grid gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Completed Excel workbook
              <input type="file" accept=".xlsx,.xls" onChange={(e) => setClientFiles((old) => ({ ...old, [row._id]: e.target.files?.[0] || null }))} className="mt-1 block w-full text-xs" />
            </label>
            <textarea value={comments[row._id] || ''} onChange={(e) => setComments((old) => ({ ...old, [row._id]: e.target.value }))} rows={2} placeholder="Optional submission note" className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white" />
            <button type="button" onClick={() => void submitWorkbook(row)} disabled={busy === row._id} className="inline-flex w-fit items-center gap-2 rounded-md bg-emerald-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"><Upload size={14} /> {busy === row._id ? 'Submitting…' : 'Submit completed Excel'}</button>
          </div>}
          {canConsultantReview && <div className="space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
            <textarea value={reasons[row._id] || ''} onChange={(e) => setReasons((old) => ({ ...old, [row._id]: e.target.value }))} rows={2} placeholder="Rejection reason (required only when rejecting)" className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white" />
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void review(row, 'APPROVE')} disabled={busy === row._id} className="inline-flex items-center gap-2 rounded-md bg-emerald-700 px-3 py-2 text-xs font-semibold text-white"><CheckCircle2 size={14} /> Approve and save to Drive</button>
              <button type="button" onClick={() => void review(row, 'REJECT')} disabled={busy === row._id} className="inline-flex items-center gap-2 rounded-md border border-rose-300 px-3 py-2 text-xs font-semibold text-rose-700 dark:border-rose-900 dark:text-rose-300"><RotateCcw size={14} /> Reject / return</button>
            </div>
          </div>}
          <details className="border-t border-slate-100 pt-2 text-xs dark:border-slate-800"><summary className="cursor-pointer font-semibold text-slate-600 dark:text-slate-300">Version history</summary><ol className="mt-2 space-y-2">{row.versions.map((v) => <li key={`${v.version}-${v.fileName}`} className="flex flex-wrap items-center justify-between gap-2"><span>v{v.version} · {v.kind.replace('_', ' ')} · {v.uploadedByName} · {new Date(v.uploadedAt).toLocaleString()}</span><a href={workbookUrl(row._id, v)} target="_blank" rel="noreferrer" className="font-semibold text-emerald-700 hover:underline dark:text-emerald-400">Open</a></li>)}</ol></details>
        </article>;
      })}
    </section>
  );
}
