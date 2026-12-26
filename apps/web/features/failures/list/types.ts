/** Public contracts for the failures list feature (issue #104). */

export interface FailureListItem {
  id: string;
  status: string;
  instanceId: string | null;
  instanceLabel: string | null;
  workflowId: string | null;
  executionId: string | null;
  errorMessage: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  priorFailureId?: string | null;
  rollbackProposed?: boolean;
}

export interface FailureInstanceOption {
  id: string;
  label: string;
}

export interface FailureFilters {
  /** Normalized status token; empty means all statuses. */
  status: string;
  /** Exact instance id; empty means all instances. */
  instanceId: string;
  /** Case-insensitive workflow id match; empty means all workflows. */
  workflowId: string;
  /** Inclusive UTC calendar day (`YYYY-MM-DD`); empty means unbounded. */
  from: string;
  /** Inclusive UTC calendar day (`YYYY-MM-DD`); empty means unbounded. */
  to: string;
}

export type FetchFailuresResult =
  | { ok: true; failures: FailureListItem[] }
  | {
      ok: false;
      error: "network" | "server" | "malformed";
      message: string;
    };
