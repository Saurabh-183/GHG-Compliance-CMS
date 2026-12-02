import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { ArrowRight, Download, ExternalLink, FileSpreadsheet } from 'lucide-react';
import { verifyToken } from '@/lib/auth';
import { connectToDatabase, isMongoObjectId } from '@/lib/db';
import { getClientFacilityIds } from '@/lib/clientFacilityAccess';
import { ReportExcelRequestModel, type IReportExcelRequest, type ReportExcelStatus } from '@/models/ReportExcelRequest';
import { UserModel } from '@/models/User';
import type { IAuthUserSession } from '@/types';

const PAGE_SIZE = 25;
const statuses: Record<ReportExcelStatus, { label: string; color: string }> = {
  AWAITING_CLIENT: { label: 'Workbook required', color: 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300' },
  SUBMITTED: { label: 'In review', color: 'bg-sky-50 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300' },
  CHANGES_REQUESTED: { label: 'Changes requested', color: 'bg-rose-50 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300' },
  APPROVED: { label: 'Approved', color: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' },
};
const filters: { value: string; label: string; statuses?: ReportExcelStatus[] }[] = [
  { value: '', label: 'All reports' },
  { value: 'action', label: 'Action required', statuses: ['AWAITING_CLIENT', 'CHANGES_REQUESTED'] },
  { value: 'review', label: 'In review', statuses: ['SUBMITTED'] },
  { value: 'approved', label: 'Approved', statuses: ['APPROVED'] },
];
const linkClass = 'inline-flex items-center gap-1.5 font-medium text-emerald-700 hover:underline dark:text-emerald-400';
const dateFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });

function reportsHref(filter: string, page = 1) {
  const query = new URLSearchParams();
  if (filter) query.set('status', filter);
  if (page > 1) query.set('page', String(page));
  return '/portal/excel-reports' + (query.size ? `?${query}` : '');
}

function WorkbookLink({ requestId, workbook, label, empty }: {
  requestId: string;
  workbook?: IReportExcelRequest['versions'][number];
  label: string;
  empty: string;
}) {
  const externalHref = workbook && /^https?:\/\//i.test(workbook.fileUrl) ? workbook.fileUrl : undefined;
  const isDownload = Boolean(workbook?.stagedFileId);
  const href = workbook?.stagedFileId
    ? `/api/report-excel-requests/${requestId}/workbook/${workbook.version}`
    : externalHref;

  return (
    <div className="min-w-0 space-y-1">
      <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">{label}</div>
      <p className="break-words text-xs text-slate-500 dark:text-slate-400">{workbook?.fileName || empty}</p>
      {href ? (
        <a
          href={href}
          target={isDownload ? undefined : '_blank'}
          rel={isDownload ? undefined : 'noopener noreferrer'}
          aria-label={`${isDownload ? 'Download' : 'Open'} ${workbook?.fileName}`}
          className={`${linkClass} text-xs`}
        >
          {isDownload ? <Download size={14} /> : <ExternalLink size={14} />}
          {isDownload ? 'Download' : 'Open workbook'}
        </a>
      ) : null}
      {isDownload && externalHref && (
        <div>
          <a href={externalHref} target="_blank" rel="noopener noreferrer" className={`${linkClass} text-xs`}>
            <ExternalLink size={13} /> Open archive
          </a>
        </div>
      )}
    </div>
  );
}

async function loadReports(session: IAuthUserSession, page: number, statusFilter?: ReportExcelStatus[]) {
  await connectToDatabase();

  let facilityIds = session.authorizedFacilityIds || [];
  if (isMongoObjectId(session.userId)) {
    const account = await UserModel.findOne({
      _id: session.userId,
      role: 'CLIENT',
      status: { $nin: ['DISABLED', 'LOCKED'] },
    }).select('clientGroupId').lean();
    facilityIds = await getClientFacilityIds(account?.clientGroupId?.toString());
  }
  if (!facilityIds.length) return [];

  return ReportExcelRequestModel.find({
    facilityId: { $in: facilityIds.map((id) => id.toUpperCase()) },
    ...(statusFilter && { status: { $in: statusFilter } }),
  })
    .select('assessmentId facilityId facilityName framework period reportTitle title status currentVersion createdAt versions.version versions.kind versions.fileName versions.fileUrl versions.stagedFileId')
    .sort({ createdAt: -1, _id: -1 })
    .skip((page - 1) * PAGE_SIZE)
    .limit(PAGE_SIZE + 1)
    .lean();
}

export default async function ClientExcelReportsPage({ searchParams }: {
  searchParams: Promise<{ page?: string; status?: string }>;
}) {
  const token = (await cookies()).get('cc_auth_token')?.value;
  const session = token ? verifyToken(token) : null;
  if (!session) redirect('/login?redirect=%2Fportal%2Fexcel-reports');
  if (session.role !== 'CLIENT') redirect('/dashboard');

  const query = await searchParams;
  const filter = filters.find((item) => item.value === query.status) ?? filters[0];
  const requestedPage = Number(query.page);
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 && requestedPage <= Math.floor(Number.MAX_SAFE_INTEGER / PAGE_SIZE)
    ? requestedPage
    : 1;
  const reports = await loadReports(session, page, filter.statuses).catch((error: unknown) => {
    console.error('Unable to load client Excel reports:', error);
    return null;
  });

  return (
    <div className="mx-auto max-w-[96rem] space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <header className="flex items-start gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 dark:border-slate-800 dark:bg-slate-900">
        <span className="rounded-xl bg-emerald-50 p-3 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
          <FileSpreadsheet size={24} aria-hidden="true" />
        </span>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Excel Reports</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Download templates and track workbook submissions for your facilities.
          </p>
        </div>
      </header>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <nav aria-label="Filter Excel reports by status" className="flex flex-wrap gap-2 border-b border-slate-200 p-3 sm:px-5 dark:border-slate-800">
          {filters.map((item) => (
            <Link
              key={item.value}
              href={reportsHref(item.value)}
              aria-current={filter.value === item.value ? 'page' : undefined}
              className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${filter.value === item.value
                ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        {!reports ? (
          <p role="alert" className="p-5 text-sm text-rose-700 dark:text-rose-400">Unable to load Excel reports. Refresh the page to try again.</p>
        ) : reports.length === 0 ? (
          <p className="p-5 text-sm text-slate-600 dark:text-slate-400">
            {filter.value || page > 1 ? 'No Excel reports match this view.' : 'No Excel reports have been requested for your facilities yet.'}
          </p>
        ) : (
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                {reports.slice(0, PAGE_SIZE).map((report) => {
                  const requestId = String(report._id);
                  const template = report.versions.find((version) => version.kind === 'CONSULTANT_TEMPLATE');
                  const submission = report.versions.find((version) => version.kind === 'CLIENT_SUBMISSION' && version.version === report.currentVersion);
                  const status = statuses[report.status];
                  const actionRequired = report.status === 'AWAITING_CLIENT' || report.status === 'CHANGES_REQUESTED';
                  return (
                    <li key={requestId} className="grid gap-4 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_10rem] lg:items-start lg:gap-6">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-semibold text-slate-700 dark:text-slate-300">{report.framework}</span>
                          <span>{report.period}</span>
                          <span>·</span>
                          <span>{dateFormat.format(report.createdAt)}</span>
                        </div>
                        <h2 className="mt-1.5 break-words text-base font-semibold text-slate-900 dark:text-white">{report.reportTitle}</h2>
                        <p className="mt-0.5 break-words text-sm text-slate-600 dark:text-slate-300">{report.title}</p>
                        <p className="mt-1 break-words text-xs text-slate-500 dark:text-slate-400">{report.facilityName || report.facilityId}</p>
                      </div>
                      <div className="grid gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-2 dark:bg-slate-950/50">
                        <WorkbookLink requestId={requestId} workbook={template} label="Consultant template" empty="No template attached" />
                        <WorkbookLink requestId={requestId} workbook={submission} label="Submitted workbook" empty="No workbook submitted" />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 lg:flex-col lg:items-end">
                        <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${status.color}`}>{status.label}</span>
                        <Link
                          href={`/portal/excel-reports/${encodeURIComponent(report.assessmentId)}`}
                          aria-label={`Open request for ${report.reportTitle}`}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${actionRequired
                            ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                            : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'}`}
                        >
                          {actionRequired ? 'Open request' : 'View request'} <ArrowRight size={14} aria-hidden="true" />
                        </Link>
                      </div>
                    </li>
                  );
                })}
          </ul>
        )}
        {reports && (page > 1 || reports.length > PAGE_SIZE) && (
          <nav aria-label="Excel report pages" className="flex items-center gap-4 border-t border-slate-200 px-4 py-3 text-sm dark:border-slate-800">
            {page > 1 && <Link href={reportsHref(filter.value, page - 1)} className={linkClass}>Previous</Link>}
            <span>Page {page}</span>
            {reports.length > PAGE_SIZE && <Link href={reportsHref(filter.value, page + 1)} className={linkClass}>Next</Link>}
          </nav>
        )}
      </section>
    </div>
  );
}
