import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase, isMongoObjectId } from '@/lib/db';
import { getSessionFromRequest, isAuthorizedForFacility } from '@/lib/auth';
import { ReportExcelRequestModel } from '@/models/ReportExcelRequest';
import { reportWorkbookDownload, reportWorkbookMimeType } from '@/lib/reportExcelStorage';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string; version: string }> }) {
  const session = getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  const { id, version } = await params;
  if (!isMongoObjectId(id) || !/^\d+$/.test(version)) {
    return NextResponse.json({ error: 'Workbook not found.' }, { status: 404 });
  }
  await connectToDatabase();
  const record = await ReportExcelRequestModel.findById(id).select('facilityId versions').lean();
  if (!record) return NextResponse.json({ error: 'Workbook not found.' }, { status: 404 });
  if (!isAuthorizedForFacility(session, record.facilityId)) {
    return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
  }
  const workbook = record.versions.find((item) => item.version === Number(version));
  if (!workbook?.stagedFileId) return NextResponse.json({ error: 'Workbook not found.' }, { status: 404 });

  return new Response(reportWorkbookDownload(workbook.stagedFileId), {
    headers: {
      'Content-Type': reportWorkbookMimeType(workbook.fileName),
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(workbook.fileName).replace(/['()*]/g, (char) => '%' + char.charCodeAt(0).toString(16))}`,
      'Cache-Control': 'private, no-store',
    },
  });
}
