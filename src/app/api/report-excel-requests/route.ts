import { NextRequest, NextResponse } from 'next/server';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { connectToDatabase } from '@/lib/db';
import { getSessionFromRequest, authorizeRole, isAuthorizedForFacility } from '@/lib/auth';
import { AssessmentModel } from '@/models/Assessment';
import { FacilityModel } from '@/models/Facility';
import { ClientGroupModel } from '@/models/ClientGroup';
import { ComplianceApplicabilityModel } from '@/models/ComplianceApplicability';
import { ReportExcelRequestModel, type IReportExcelRequest } from '@/models/ReportExcelRequest';
import { uploadBytesToComplianceVault } from '@/lib/driveVaultServer';
import { validateExcelWorkbook } from '@/lib/reportExcelTemplates';
import { Notification } from '@/models/Notification';
import { UserModel } from '@/models/User';

const safeSegment = (value: string) => value.trim().replace(/[\\/:*?"<>|#%{}[\]^`]/g, '-').replace(/\s+/g, ' ').slice(0, 100);

async function resolveAssessment(assessmentId: string) {
  let assessment: any = await AssessmentModel.findById(assessmentId).lean().catch(() => null);
  if (!assessment) {
    const { parseAssessmentId } = await import('@/lib/assessmentIds');
    const parsed = parseAssessmentId(assessmentId);
    if (!parsed) return null;
    assessment = {
      _id: assessmentId,
      facilityId: parsed.facilityId,
      complianceType: parsed.complianceType,
      period: parsed.period,
    };
  }
  return assessment;
}

export async function GET(request: NextRequest) {
  try {
    await connectToDatabase();
    const session = getSessionFromRequest(request);
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const assessmentId = request.nextUrl.searchParams.get('assessmentId') || '';
    if (!assessmentId) return NextResponse.json({ error: 'assessmentId is required.' }, { status: 400 });
    const assessment = await resolveAssessment(assessmentId);
    if (!assessment || !isAuthorizedForFacility(session, assessment.facilityId)) {
      return NextResponse.json({ error: 'Assessment not found or forbidden.' }, { status: 404 });
    }
    const rows = await ReportExcelRequestModel.find({
      assessmentId,
      facilityId: String(assessment.facilityId).toUpperCase(),
    }).sort({ createdAt: -1 }).lean();
    return NextResponse.json({ success: true, data: rows.map((row) => ({
      ...row,
      _id: String(row._id),
      versions: session.role === 'CLIENT'
        ? row.versions.map((v) => ({ ...v, fileUrl: v.fileUrl, fileId: undefined }))
        : row.versions,
    })) });
  } catch (error) {
    console.error('Report Excel request list failed:', error);
    return NextResponse.json({ error: 'Unable to load Excel requests.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    await connectToDatabase();
    const session = getSessionFromRequest(request);
    if (!authorizeRole(session, ['CONSULTANT'])) return NextResponse.json({ error: 'Only consultants can create Excel requests.' }, { status: 403 });

    const form = await request.formData();
    const assessmentId = String(form.get('assessmentId') || '');
    const reportTitle = String(form.get('reportTitle') || '').trim();
    const title = String(form.get('title') || '').trim();
    const description = String(form.get('description') || '').trim();
    const templateTypeRaw = String(form.get('templateType') || '');
    const dueDateRaw = String(form.get('dueDate') || '');
    if (dueDateRaw && Number.isNaN(new Date(dueDateRaw).getTime())) {
      return NextResponse.json({ error: 'Enter a valid due date.' }, { status: 400 });
    }
    if (!assessmentId || !reportTitle || !title || !description) {
      return NextResponse.json({ error: 'Assessment, report title, request title and description are required.' }, { status: 400 });
    }
    if (!['TEMPLATE_1', 'TEMPLATE_2', 'CUSTOM'].includes(templateTypeRaw)) {
      return NextResponse.json({ error: 'Choose one of the supported predefined templates or upload a custom Excel workbook.' }, { status: 400 });
    }
    const templateType = templateTypeRaw as IReportExcelRequest['templateType'];

    const assessment = await resolveAssessment(assessmentId);
    if (!assessment || !isAuthorizedForFacility(session, assessment.facilityId)) return NextResponse.json({ error: 'Assessment not found or forbidden.' }, { status: 404 });
    const facility = await FacilityModel.findOne({ facilityId: String(assessment.facilityId).toUpperCase() }).lean();
    if (!facility) return NextResponse.json({ error: 'Facility not found.' }, { status: 404 });
    const applicability = await ComplianceApplicabilityModel.findOne({
      facilityId: facility.facilityId,
      complianceType: assessment.complianceType,
      isApplicable: true,
      $or: [{ period: assessment.period }, { period: new RegExp(String(assessment.period).replace(/^FY/i, ''), 'i') }],
    }).lean();
    if (!applicability) return NextResponse.json({ error: 'This framework is not applicable to the selected facility and financial year.' }, { status: 409 });

    const group = await ClientGroupModel.findById(facility.clientGroupId).lean();
    const companyName = group?.name || 'Company';
    const file = form.get('file');
    let buffer: Buffer;
    let fileName: string;
    let mimeType: string;

    if (templateType === 'CUSTOM') {
      if (!(file instanceof File) || !file.size) return NextResponse.json({ error: 'Upload the consultant Excel workbook.' }, { status: 400 });
      if (!/\.(xlsx|xls)$/i.test(file.name)) return NextResponse.json({ error: 'Only .xlsx or .xls workbooks are accepted.' }, { status: 400 });
      if (file.size > 15 * 1024 * 1024) return NextResponse.json({ error: 'Excel file must not exceed 15 MB.' }, { status: 400 });
      buffer = Buffer.from(await file.arrayBuffer());
      try { validateExcelWorkbook(buffer); } catch (validationError) {
        return NextResponse.json({ error: validationError instanceof Error ? validationError.message : 'Invalid Excel workbook.' }, { status: 400 });
      }
      fileName = file.name.replace(/[\\/:*?"<>|]/g, '_');
      mimeType = file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    } else {
      const templateFiles = {
        TEMPLATE_1: 'REPORT_TEMPLATE_1.xlsx',
        TEMPLATE_2: 'REPORT_TEMPLATE_2.xlsx',
      } as const;
      const templateFile = templateFiles[templateType as keyof typeof templateFiles];
      const templatePath = path.join(process.cwd(), 'public', 'report-excel-templates', templateFile);
      try {
        buffer = await readFile(templatePath);
      } catch {
        return NextResponse.json({ error: `The predefined workbook ${templateFile} is missing from public/report-excel-templates.` }, { status: 500 });
      }
      validateExcelWorkbook(buffer);
      fileName = `CarbonCrunch_${templateType}_${safeSegment(reportTitle)}_${safeSegment(assessment.period)}.xlsx`;
      mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    }

    const drivePath = [
      safeSegment(companyName),
      safeSegment(`${facility.facilityId} - ${facility.name}`),
      safeSegment(assessment.period),
      safeSegment(reportTitle),
      'Excel',
    ].join('/');
    const uploaded = await uploadBytesToComplianceVault({ vaultFolderPath: drivePath, fileName, mimeType, buffer });
    const requestDoc = await ReportExcelRequestModel.create({
      assessmentId,
      facilityId: facility.facilityId,
      companyId: String(facility.clientGroupId),
      companyName,
      facilityName: facility.name,
      framework: assessment.complianceType,
      period: assessment.period,
      reportTitle,
      title,
      description,
      templateType,
      status: 'AWAITING_CLIENT',
      createdBy: session!.userId,
      createdByName: session!.name,
      dueDate: dueDateRaw ? new Date(dueDateRaw) : undefined,
      currentVersion: 1,
      versions: [{
        version: 1, kind: 'CONSULTANT_TEMPLATE', fileName, fileUrl: uploaded.vaultUrl,
        fileId: uploaded.vaultFileId, folderUrl: uploaded.vaultFolderUrl,
        uploadedBy: session!.userId, uploadedByName: session!.name, uploadedAt: new Date(),
      }],
    });

    const notificationBase = {
      recipientRole: 'CLIENT' as const,
      senderRole: 'CONSULTANT' as const,
      senderName: session!.name,
      type: 'REGULATORY_DATA_REQUESTED' as const,
      title: 'New Excel data request',
      message: `${title} — ${reportTitle} (${assessment.complianceType}, ${assessment.period}) is ready for ${facility.name}.`,
      facilityId: facility.facilityId,
      linkUrl: `/portal/regulatory/${encodeURIComponent(assessmentId)}`,
      isRead: false,
    };
    try {
      const clientQuery: Record<string, unknown> = {
        role: 'CLIENT',
        status: { $ne: 'DISABLED' },
      };
      if (facility.clientGroupId) {
        clientQuery.$or = [
          { clientGroupId: facility.clientGroupId },
          { authorizedFacilityIds: facility.facilityId },
        ];
      } else {
        clientQuery.authorizedFacilityIds = facility.facilityId;
      }
      const clientUsers = await UserModel.find(clientQuery).select('_id').lean();
      if (clientUsers.length) {
        await Notification.insertMany(clientUsers.map((client) => ({
          ...notificationBase,
          recipientUserId: String(client._id),
        })));
      } else {
        await Notification.create(notificationBase);
      }
    } catch (notificationError) {
      console.error('Excel request notification failed:', notificationError);
    }

    return NextResponse.json({ success: true, data: requestDoc, message: 'Excel request sent to the client.' }, { status: 201 });
  } catch (error) {
    console.error('Create report Excel request failed:', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to create Excel request.' }, { status: 500 });
  }
}
