import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/db';
import { getSessionFromRequest, authorizeRole, isAuthorizedForFacility } from '@/lib/auth';
import { ReportExcelRequestModel } from '@/models/ReportExcelRequest';
import { Notification } from '@/models/Notification';

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await connectToDatabase();
    const session = getSessionFromRequest(request);
    if (!authorizeRole(session, ['CONSULTANT'])) return NextResponse.json({ error: 'Only consultants can review Excel submissions.' }, { status: 403 });
    const { id } = await params;
    const record = await ReportExcelRequestModel.findById(id);
    if (!record) return NextResponse.json({ error: 'Excel request not found.' }, { status: 404 });
    if (!isAuthorizedForFacility(session, record.facilityId)) return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
    if (record.status !== 'SUBMITTED') return NextResponse.json({ error: 'Only submitted workbooks can be reviewed.' }, { status: 409 });
    const body = await request.json() as { action?: string; reason?: string };
    if (!['APPROVE', 'REJECT'].includes(body.action || '')) return NextResponse.json({ error: 'Choose approve or reject.' }, { status: 400 });
    const reason = String(body.reason || '').trim();
    if (body.action === 'REJECT' && reason.length < 5) return NextResponse.json({ error: 'A rejection reason of at least 5 characters is required.' }, { status: 400 });

    const action = body.action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    const updated = await ReportExcelRequestModel.findOneAndUpdate(
      { _id: id, status: 'SUBMITTED' },
      {
        $set: {
          status: action === 'APPROVED' ? 'APPROVED' : 'CHANGES_REQUESTED',
          rejectionReason: action === 'REJECTED' ? reason : undefined,
          approvedAt: action === 'APPROVED' ? new Date() : undefined,
          approvedByName: action === 'APPROVED' ? session!.name : undefined,
        },
        $push: { reviewHistory: {
          action, reason: action === 'REJECTED' ? reason : undefined,
          reviewedBy: session!.userId, reviewedByName: session!.name, reviewedAt: new Date(),
        } },
      },
      { new: true, runValidators: true },
    );
    if (!updated) return NextResponse.json({ error: 'This submission has already been reviewed. Refresh the page.' }, { status: 409 });

    await Notification.create({
      recipientRole: 'CLIENT', recipientUserId: record.clientUserId, senderRole: 'CONSULTANT', senderName: session!.name,
      type: action === 'APPROVED' ? 'REGULATORY_APPROVED' : 'REGULATORY_RETURNED',
      title: action === 'APPROVED' ? 'Excel submission approved' : 'Excel submission needs correction',
      message: action === 'APPROVED'
        ? `Your workbook for "${record.title}" (${record.reportTitle}) was approved.`
        : `Your workbook for "${record.title}" was returned. Reason: ${reason}`,
      facilityId: record.facilityId, linkUrl: `/portal/regulatory/${encodeURIComponent(record.assessmentId)}`, isRead: false,
    });
    return NextResponse.json({ success: true, data: updated, message: action === 'APPROVED' ? 'Excel submission approved.' : 'Excel submission returned to the client.' });
  } catch (error) {
    console.error('Excel request review failed:', error);
    return NextResponse.json({ error: 'Unable to save the Excel review.' }, { status: 500 });
  }
}
