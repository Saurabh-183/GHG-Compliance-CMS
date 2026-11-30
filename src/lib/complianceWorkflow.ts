import { normalizeFinancialYearPeriod } from '@/lib/financialYears';
import type { ComplianceType, WorkflowStatus } from '@/types';

export type ComplianceScope = { facilityId: string; complianceType: ComplianceType; period: string };
export type ComplianceWorkflowRow = ComplianceScope & { workflowStatus: WorkflowStatus };

const rank: Record<WorkflowStatus, number> = {
  NOT_STARTED: 0,
  DATA_COLLECTION: 1,
  UNDER_REVIEW: 2,
  APPROVED: 3,
  SUBMITTED: 4,
};

export function complianceScopeKey({ facilityId, complianceType, period }: ComplianceScope): string {
  return `${facilityId.trim().toUpperCase()}|${complianceType}|${normalizeFinancialYearPeriod(period) ?? period.trim().toUpperCase()}`;
}

export function preferWorkflowStatus(current: WorkflowStatus, next: WorkflowStatus): WorkflowStatus {
  return (rank[next] ?? 0) >= (rank[current] ?? 0) ? next : current;
}

export function groupApplicableWorkflows(rows: (ComplianceWorkflowRow & { isApplicable: boolean })[]) {
  const unique = new Map<string, ComplianceWorkflowRow>();
  for (const row of rows) {
    if (row.isApplicable) unique.set(complianceScopeKey(row), row);
  }
  const byFacility: Record<string, ComplianceWorkflowRow[]> = {};
  for (const row of unique.values()) {
    (byFacility[row.facilityId.toUpperCase()] ??= []).push(row);
  }
  return byFacility;
}
