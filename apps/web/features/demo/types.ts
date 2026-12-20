/**
 * View-model contracts for the public read-only `/demo` screen (issue #109).
 * Demo detail reuses the failure detail view model so the existing read-only
 * cards render without a second parser or shape.
 */
import type {
  FailureDetail,
  FetchFailureDetailResult,
} from "@/features/failures/detail/types";

export interface DemoTenant {
  slug: string;
  name: string;
}

export interface DemoFailureListItem {
  id: string;
  status: string;
  instanceId: string | null;
  workflowId: string | null;
  executionId: string | null;
  errorMessage: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  fingerprint: string;
}

export interface DemoOverview {
  tenant: DemoTenant;
  failures: DemoFailureListItem[];
}

export type DemoDetail = FailureDetail;

export type DemoLoadErrorKind = "network" | "server" | "malformed";

export type FetchDemoOverviewResult =
  | { ok: true; overview: DemoOverview }
  | { ok: false; error: "not_found" }
  | { ok: false; error: DemoLoadErrorKind; message: string };

export type FetchDemoDetailResult = FetchFailureDetailResult;
