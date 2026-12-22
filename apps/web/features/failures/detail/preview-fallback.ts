/**
 * Viewer-aware failure detail transport (issue #374). In read-only demo
 * preview mode a placeholder or unknown failure id falls back to the first
 * seeded demo failure so the authenticated detail cards render in the tour;
 * real workspaces keep the normal not-found state.
 */
import { fetchDemoOverview } from "@/features/demo/client";
import { fetchFailureDetail } from "@/features/failures/detail/client";
import type { FetchFailureDetailResult } from "@/features/failures/detail/types";

export async function fetchFailureDetailForViewer(
  id: string,
  preview: boolean,
  fetchFn: typeof fetch = fetch,
): Promise<FetchFailureDetailResult> {
  const result = await fetchFailureDetail(id, fetchFn);
  if (!preview || result.ok || result.error !== "not_found") return result;
  const overview = await fetchDemoOverview(fetchFn);
  if (!overview.ok) return result;
  const sampleId = overview.overview.failures[0]?.id;
  if (sampleId === undefined || sampleId === id) return result;
  const sample = await fetchFailureDetail(sampleId, fetchFn);
  return sample.ok ? sample : result;
}
