import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { ReportExcelRequests } from '@/components/regulatory/ReportExcelRequests';

export default async function ClientExcelReportRequestsPage({ params }: {
  params: Promise<{ assessmentId: string }>;
}) {
  const { assessmentId } = await params;

  return (
    <div className="mx-auto max-w-[96rem] space-y-5 px-4 py-8 sm:px-6 lg:px-8">
      <Link
        href="/portal/excel-reports"
        className="inline-flex items-center gap-2 text-sm font-medium text-emerald-700 hover:underline dark:text-emerald-400"
      >
        <ArrowLeft size={16} /> Back to Excel Reports
      </Link>
      <ReportExcelRequests key={assessmentId} assessmentId={assessmentId} />
    </div>
  );
}
