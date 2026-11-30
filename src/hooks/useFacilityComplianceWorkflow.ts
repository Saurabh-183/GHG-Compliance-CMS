import { useEffect, useState } from 'react';
import { groupApplicableWorkflows, type ComplianceWorkflowRow } from '@/lib/complianceWorkflow';
import { watchClientDirectory } from '@/lib/watchClientDirectory';

export function useFacilityComplianceWorkflow(period: string) {
  const [result, setResult] = useState<{ period: string; byFacility: Record<string, ComplianceWorkflowRow[]> }>();

  useEffect(() => {
    const controller = new AbortController();
    const stop = watchClientDirectory(async () => {
      try {
        const response = await fetch(`/api/compliance-applicability?period=${encodeURIComponent(period)}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok) return;
        const { data } = await response.json() as { data: (ComplianceWorkflowRow & { isApplicable: boolean })[] };
        if (!controller.signal.aborted) setResult({ period, byFacility: groupApplicableWorkflows(data) });
      } catch (error) {
        if (!controller.signal.aborted) console.error('Unable to load facility compliance workflow:', error);
      }
    });
    return () => {
      stop();
      controller.abort();
    };
  }, [period]);

  return result?.period === period ? result.byFacility : undefined;
}
