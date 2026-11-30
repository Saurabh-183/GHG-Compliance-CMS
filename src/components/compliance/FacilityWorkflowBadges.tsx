import { StatusBadge } from '@/components/common/StatusBadge';
import type { ComplianceWorkflowRow } from '@/lib/complianceWorkflow';

export function FacilityWorkflowBadges({ rows }: { rows: ComplianceWorkflowRow[] }) {
  if (!rows.length) return <span className="text-xs text-slate-500">No applicable frameworks</span>;

  return (
    <div className="flex flex-wrap gap-2">
      {rows.map((row) => (
        <span key={row.complianceType} className="inline-flex items-center gap-1.5 text-xs">
          <strong>{row.complianceType}</strong>
          <StatusBadge status={row.workflowStatus} type="workflow" size="sm" />
        </span>
      ))}
    </div>
  );
}
