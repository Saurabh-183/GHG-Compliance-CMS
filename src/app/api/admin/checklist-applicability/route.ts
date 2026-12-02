import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/db';
import { authorizeRole, getSessionFromRequest } from '@/lib/auth';
import { FacilityModel } from '@/models/Facility';
import { getFacilityDataChecklist, saveFacilityDataChecklist } from '@/lib/facilityDataChecklistStore';
import { DEFAULT_CHECKLIST_PERIOD } from '@/lib/facilityDataChecklistTemplate';
import { buildApplicableRequirementsList } from '@/lib/applicableRequirements';
import { CHECKLIST_MASTER_VERSION, DATA_REQUIREMENT_MASTER, applicabilityToLegacyChecklistStatus } from '@/lib/dataRequirementMaster';
import { ensureDefaultMasterVersion } from '@/models/ChecklistMasterVersion';
import type { ChecklistApplicabilityStatus, IFacilityDataChecklistItem } from '@/types';

export async function GET(request: NextRequest) {
  const session = getSessionFromRequest(request);
  if (!authorizeRole(session, ['ADMIN'])) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const period = request.nextUrl.searchParams.get('period') || DEFAULT_CHECKLIST_PERIOD;
  await connectToDatabase();
  await ensureDefaultMasterVersion();

  const facilities = await FacilityModel.find({}).select('facilityId name clientGroupId').lean();
  const matrix: Array<{
    facilityId: string;
    facilityName?: string;
    items: ReturnType<typeof buildApplicableRequirementsList>;
  }> = [];

  for (const facility of facilities) {
    const checklist = await getFacilityDataChecklist(facility.facilityId, period, facility.name);
    matrix.push({
      facilityId: facility.facilityId,
      facilityName: facility.name,
      items: buildApplicableRequirementsList(checklist),
    });
  }

  return NextResponse.json({
    success: true,
    data: {
      versionId: CHECKLIST_MASTER_VERSION,
      period,
      columns: DATA_REQUIREMENT_MASTER.map((r) => ({
        itemKey: r.itemKey,
        requirementId: r.requirementId,
        label: r.sourceColumnLabel,
        category: r.category,
      })),
      facilities: matrix,
    },
  });
}

export async function PUT(request: NextRequest) {
  const session = getSessionFromRequest(request);
  if (!authorizeRole(session, ['ADMIN'])) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = (await request.json()) as {
    facilityId: string;
    period?: string;
    itemKey: string;
    applicability: ChecklistApplicabilityStatus;
    notes?: string;
    specialInstruction?: string;
  };

  if (!body.facilityId || !body.itemKey || !body.applicability) {
    return NextResponse.json({ error: 'facilityId, itemKey and applicability are required.' }, { status: 400 });
  }

  const period = body.period || DEFAULT_CHECKLIST_PERIOD;
  const facilityId = body.facilityId.toUpperCase();
  const checklist = await getFacilityDataChecklist(facilityId, period);

  const items = checklist.items.map((item) => {
    if (item.itemKey !== body.itemKey) return item;
    return {
      ...item,
      applicability: body.applicability,
      applicabilityOverride: true,
      importedApplicability: item.importedApplicability ?? item.applicability,
      status: applicabilityToLegacyChecklistStatus(body.applicability, item.status === 'RECEIVED'),
      notes: body.notes ?? item.notes,
      specialInstruction: body.specialInstruction ?? item.specialInstruction,
    } satisfies IFacilityDataChecklistItem;
  });

  const updated = await saveFacilityDataChecklist(facilityId, period, {
    items,
    lastUpdatedByName: session?.name,
  });

  return NextResponse.json({ success: true, data: updated });
}
