import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase, isMongoObjectId } from '@/lib/db';
import { getSessionFromRequest, authorizeRole, isAuthorizedForFacility } from '@/lib/auth';
import { ReportExcelRequestModel } from '@/models/ReportExcelRequest';
import { Notification } from '@/models/Notification';
import { ClientGroupModel } from '@/models/ClientGroup';
import { createDriveArchiveClient, createDriveReadClient } from '@/lib/driveVaultAuth';
import { uploadBytesToComplianceVault, VaultPlacementError } from '@/lib/driveVaultServer';
import { readLocalVaultFileBytes, readLocalVaultFileMeta } from '@/lib/localVaultUpload';
import { readStagedReportWorkbook, reportWorkbookMimeType } from '@/lib/reportExcelStorage';
import { buildVaultFolderPath } from '@/lib/driveVaultShared';
import { ClientSubmissionFolderConflict, findClientSubmissionDriveFolder } from '@/lib/clientSubmissionDriveFolder';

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
    const available = {
      _id: id, status: 'SUBMITTED' as const, currentVersion: record.currentVersion,
      $or: [{ approvalLeaseUntil: { $exists: false } }, { approvalLeaseUntil: { $lte: new Date() } }],
    };
    let archived;
    let approvalLeaseUntil: Date | undefined;
    if (action === 'APPROVED') {
      const versionIndex = record.versions.findIndex((version) =>
        version.version === record.currentVersion && version.kind === 'CLIENT_SUBMISSION');
      const workbook = record.versions[versionIndex];
      if (!workbook) return NextResponse.json({ error: 'The submitted workbook is missing.' }, { status: 409 });
      const archive = await createDriveArchiveClient();
      if (!archive) return NextResponse.json({ error: 'Connect a writable Google Drive vault before approving the workbook.' }, { status: 503 });
      const previousAuthMode = workbook.archiveAuthMode ?? 'service-account';
      const reusableFileId = previousAuthMode === archive.authMode ? workbook.archiveFileId : undefined;
      const reservedFileId = reusableFileId || (await archive.drive.files.generateIds({ count: 1, space: 'drive' })).data.ids?.[0];
      if (!reservedFileId) throw new Error('Google Drive did not reserve a file ID.');
      approvalLeaseUntil = new Date(Date.now() + 10 * 60_000);
      const claimed = await ReportExcelRequestModel.updateOne(
        {
          ...available,
          [`versions.${versionIndex}.archiveFileId`]: workbook.archiveFileId ?? { $exists: false },
        },
        { $set: {
          approvalLeaseUntil,
          [`versions.${versionIndex}.archiveFileId`]: reservedFileId,
          [`versions.${versionIndex}.archiveAuthMode`]: archive.authMode,
        } },
      );
      if (!claimed.matchedCount) {
        return NextResponse.json({ error: 'This submission is already being reviewed. Refresh the page.' }, { status: 409 });
      }

      try {
        let buffer: Buffer;
        if (workbook.stagedFileId) {
          buffer = await readStagedReportWorkbook(workbook.stagedFileId);
        } else {
          const legacyFileId = workbook.fileId;
          if (!legacyFileId) throw new Error('The submitted workbook has no stored file ID.');
          const localFile = await readLocalVaultFileMeta(legacyFileId);
          if (localFile) {
            buffer = await readLocalVaultFileBytes(localFile);
          } else {
            const legacyDrive = await createDriveReadClient() ?? archive.drive;
            const download = await legacyDrive.files.get({ fileId: legacyFileId, alt: 'media', supportsAllDrives: true }, { responseType: 'arraybuffer' });
            buffer = Buffer.from(download.data as ArrayBuffer);
          }
        }
        const category = 'Client_Consumption_Sheets';
        const mappedFolder = await findClientSubmissionDriveFolder(record.facilityId, record.period, category);
        const group = !mappedFolder && isMongoObjectId(record.companyId)
          ? await ClientGroupModel.findById(record.companyId).select('code name').lean()
          : null;
        const vaultFolderPath = mappedFolder
          ? mappedFolder.pathNames.slice(1).join('/')
          : buildVaultFolderPath({
            requirement: record,
            clientGroupCode: group?.code,
            clientGroupName: group?.name || record.companyName,
          }, category);
        archived = await uploadBytesToComplianceVault({
          vaultFolderPath,
          targetFolderId: mappedFolder?.driveId,
          fileName: workbook.fileName,
          mimeType: reportWorkbookMimeType(workbook.fileName),
          buffer,
          archive: { ...archive, fileId: reservedFileId, subfolder: record.framework },
        });
      } catch (error) {
        await ReportExcelRequestModel.updateOne({ _id: id, approvalLeaseUntil }, { $unset: { approvalLeaseUntil: 1 } });
        console.error('Excel approval archive failed:', error);
        const quotaError = error instanceof Error && /service accounts do not have storage quota/i.test(error.message);
        return NextResponse.json({
          error: error instanceof VaultPlacementError ? error.message : quotaError
            ? 'The vault folder must be inside a Google Workspace Shared drive when using a service account. The workbook is still awaiting review.'
            : 'Unable to archive the workbook in Google Drive. Check the vault connection and folder permissions, then retry approval.',
        }, { status: error instanceof ClientSubmissionFolderConflict ? 409 : 502 });
      }
    }

    const updated = await ReportExcelRequestModel.findOneAndUpdate(
      {
        ...(approvalLeaseUntil ? { _id: id, status: 'SUBMITTED', currentVersion: record.currentVersion, approvalLeaseUntil } : available),
        'versions.version': record.currentVersion,
      },
      {
        $set: {
          status: action === 'APPROVED' ? 'APPROVED' : 'CHANGES_REQUESTED',
          rejectionReason: action === 'REJECTED' ? reason : undefined,
          approvedAt: action === 'APPROVED' ? new Date() : undefined,
          approvedByName: action === 'APPROVED' ? session!.name : undefined,
          ...(archived && {
            'versions.$.fileUrl': archived.vaultUrl,
            'versions.$.fileId': archived.vaultFileId,
            'versions.$.folderUrl': archived.vaultFolderUrl,
          }),
        },
        $unset: { approvalLeaseUntil: 1, ...(action === 'APPROVED' && { rejectionReason: 1 }) },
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
      facilityId: record.facilityId, linkUrl: `/portal/excel-reports/${encodeURIComponent(record.assessmentId)}`, isRead: false,
    }).catch((error: unknown) => console.error('Excel review notification failed:', error));
    return NextResponse.json({ success: true, data: updated, message: action === 'APPROVED' ? 'Excel submission approved and archived in Google Drive.' : 'Excel submission returned to the client.' });
  } catch (error) {
    console.error('Excel request review failed:', error);
    return NextResponse.json({ error: 'Unable to save the Excel review.' }, { status: 500 });
  }
}
