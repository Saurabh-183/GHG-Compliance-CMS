import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/db';
import { getSessionFromRequest, isAuthorizedForFacility } from '@/lib/auth';
import { ReportExcelRequestModel } from '@/models/ReportExcelRequest';
import { uploadBytesToComplianceVault } from '@/lib/driveVaultServer';
import { validateExcelWorkbook } from '@/lib/reportExcelTemplates';
import { Notification } from '@/models/Notification';

const safe = (s: string) => s.trim().replace(/[\\/:*?"<>|#%{}[\]^`]/g, '-').replace(/\s+/g, ' ').slice(0, 100);

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await connectToDatabase();
    const session = getSessionFromRequest(request);
    if (!session || session.role !== 'CLIENT') return NextResponse.json({ error: 'Only client users can submit the completed workbook.' }, { status: 403 });
    const { id } = await params;
    const record = await ReportExcelRequestModel.findById(id);
    if (!record) return NextResponse.json({ error: 'Excel request not found.' }, { status: 404 });
    if (!isAuthorizedForFacility(session, record.facilityId)) return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
    if (record.status === 'APPROVED') return NextResponse.json({ error: 'This Excel request is already approved and locked.' }, { status: 409 });
    const form = await request.formData();
    const file = form.get('file');
    const comment = String(form.get('comment') || '').trim();
    if (!(file instanceof File) || !file.size) return NextResponse.json({ error: 'Choose the completed Excel workbook.' }, { status: 400 });
    if (!/\.(xlsx|xls)$/i.test(file.name)) return NextResponse.json({ error: 'Only .xlsx or .xls workbooks are accepted.' }, { status: 400 });
    if (file.size > 15 * 1024 * 1024) return NextResponse.json({ error: 'Excel file must not exceed 15 MB.' }, { status: 400 });
    const buffer = Buffer.from(await file.arrayBuffer());
    try { validateExcelWorkbook(buffer); } catch (validationError) {
      return NextResponse.json({ error: validationError instanceof Error ? validationError.message : 'Invalid Excel workbook.' }, { status: 400 });
    }

    const fileName = `v${record.currentVersion + 1}_${safe(file.name)}`;
    const folderPath = [
      safe(record.companyName), safe(`${record.facilityId} - ${record.facilityName}`), safe(record.period),
      safe(record.reportTitle), 'Excel',
    ].join('/');
    const uploaded = await uploadBytesToComplianceVault({
      vaultFolderPath: folderPath, fileName,
      mimeType: file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer,
    });

    const nextVersion = record.currentVersion + 1;
    const updated = await ReportExcelRequestModel.findOneAndUpdate(
      { _id: id, status: { $in: ['AWAITING_CLIENT', 'CHANGES_REQUESTED'] }, currentVersion: record.currentVersion },
      {
        $set: { status: 'SUBMITTED', currentVersion: nextVersion, rejectionReason: undefined, clientUserId: session.userId },
        $push: { versions: {
          version: nextVersion, kind: 'CLIENT_SUBMISSION', fileName, fileUrl: uploaded.vaultUrl,
          fileId: uploaded.vaultFileId, folderUrl: uploaded.vaultFolderUrl,
          uploadedBy: session.userId, uploadedByName: session.name, uploadedAt: new Date(), comment,
        } },
      },
      { new: true, runValidators: true },
    );
    if (!updated) return NextResponse.json({ error: 'This request changed while you were submitting. Refresh and try again.' }, { status: 409 });

    await Notification.create({
      recipientRole: 'CONSULTANT', recipientUserId: record.createdBy, senderRole: 'CLIENT', senderName: session.name,
      type: 'REGULATORY_SUBMITTED', title: 'Excel workbook submitted',
      message: `${session.name} submitted version ${nextVersion} for "${record.title}" — ${record.reportTitle}.`,
      facilityId: record.facilityId, linkUrl: `/assessments/${encodeURIComponent(record.assessmentId)}`, isRead: false,
    });
    return NextResponse.json({ success: true, data: updated, message: 'Completed Excel workbook submitted for consultant review.' });
  } catch (error) {
    console.error('Client Excel submission failed:', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to submit the workbook.' }, { status: 500 });
  }
}
