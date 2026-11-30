import 'server-only';

import { AssessmentModel } from '@/models/Assessment';
import { DataRequirementModel } from '@/models/DataRequirement';
import { complianceScopeKey, preferWorkflowStatus, type ComplianceWorkflowRow } from '@/lib/complianceWorkflow';
import type { WorkflowStatus } from '@/types';

export async function loadComplianceWorkflow(
  applicableRows: ComplianceWorkflowRow[],
  assessments?: ComplianceWorkflowRow[],
): Promise<Map<string, WorkflowStatus>> {
  const statuses = new Map<string, WorkflowStatus>();
  if (!applicableRows.length) return statuses;

  const facilityIds = [...new Set(applicableRows.map((row) => row.facilityId))];
  const [requests, assessmentRows] = await Promise.all([
    DataRequirementModel.find({ facilityId: { $in: facilityIds }, isApplicable: { $ne: false } })
      .select('facilityId period linkedCompliances -_id').lean(),
    assessments ?? AssessmentModel.find({ facilityId: { $in: facilityIds } })
      .select('facilityId period complianceType workflowStatus -_id').lean(),
  ]);

  for (const row of applicableRows) {
    const key = complianceScopeKey(row);
    statuses.set(key, preferWorkflowStatus(statuses.get(key) ?? 'NOT_STARTED', row.workflowStatus));
  }
  for (const row of assessmentRows) {
    const key = complianceScopeKey(row);
    const status = statuses.get(key);
    if (status) statuses.set(key, preferWorkflowStatus(status, row.workflowStatus));
  }
  for (const request of requests) {
    for (const complianceType of request.linkedCompliances || []) {
      const key = complianceScopeKey({ ...request, complianceType });
      if (statuses.get(key) === 'NOT_STARTED') statuses.set(key, 'DATA_COLLECTION');
    }
  }

  return statuses;
}
