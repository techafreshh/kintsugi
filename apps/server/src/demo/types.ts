/**
 * Demo domain contracts (issue #109): pure fixture shapes, seeder repository
 * port and summary counts, plus public read service ports/outcomes. Framework-
 * and SQL-free so the CLI, API, and repository share one contract.
 */
import type {
  FailureDetailEntry,
  FailureListEntry,
  FailureService,
} from "../failures/index.js";
import type { EvidencePointer } from "../pipeline/evidence.js";
import type { TimelineNode } from "../pipeline/timeline.js";
import type { ReplayAssertion } from "../replay/assertions.js";

export interface DemoFixtureTenant {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  updatedAt: string;
}

export interface DemoFixtureInstance {
  id: string;
  name: string;
  baseUrl: string;
  status: string;
  deploymentType: "cloud" | "self_hosted";
  scopes: string[];
  healthStatus: string;
  lastCheckedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface DemoFixtureDiagnosis {
  id: string;
  failureClass: string;
  summary: string;
  rootCause: string;
  confidence: number;
  ruleHits: string[];
  evidence: EvidencePointer[];
  model: string;
  mode: string;
  affectedNodes: string[];
  recommendedFix: string;
  complex: boolean;
  createdAt: string;
}

export interface DemoFixturePatch {
  id: string;
  status: string;
  riskLevel: string;
  patch: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  verifiedAt?: string;
  verifiedExecutionId?: string;
  mttrMs?: number;
}

export interface DemoFixtureReplay {
  id: string;
  status: string;
  runnerType: string;
  assertions: ReplayAssertion[];
  outcome: string | null;
  mockedCalls: number;
  violations: number;
  durationMs: number;
  startedAt: string;
  completedAt: string;
  result: Record<string, unknown>;
  createdAt: string;
}

export interface DemoFixtureFailure {
  id: string;
  instanceId: string;
  workflowId: string;
  executionId: string;
  status: string;
  payload: Record<string, unknown>;
  errorMessage: string;
  timeline: TimelineNode[];
  captureCompletedAt: string;
  createdAt: string;
  updatedAt: string;
  verifiedAt?: string;
  verifiedExecutionId?: string;
  mttrMs?: number;
  diagnosis: DemoFixtureDiagnosis;
  patch: DemoFixturePatch | null;
  replay: DemoFixtureReplay | null;
  patchRefusalReason?: string | null;
}

export interface DemoFixture {
  tenant: DemoFixtureTenant;
  instance: DemoFixtureInstance;
  failures: DemoFixtureFailure[];
}

export interface DemoSeedCounts {
  tenants: number;
  instances: number;
  failures: number;
  diagnoses: number;
  patches: number;
  replays: number;
}

export interface DemoSeedSummary {
  ok: true;
  tenantId: string;
  tenantSlug: string;
  counts: DemoSeedCounts;
}

export interface DemoSeedRepository {
  seed(fixture: DemoFixture): Promise<DemoSeedSummary>;
}

export interface DemoSeeder {
  run(): Promise<DemoSeedSummary>;
}

export interface DemoSeederOptions {
  repository: DemoSeedRepository;
  fixture?: () => DemoFixture;
}

export interface DemoServiceTenant {
  id: string;
  slug: string;
  name: string;
}

export interface DemoServiceOptions {
  findTenantBySlug(slug: string): Promise<DemoServiceTenant | null>;
  failures: FailureService;
}

export type DemoOverviewOutcome =
  | {
      ok: true;
      tenant: { slug: string; name: string };
      failures: FailureListEntry[];
    }
  | { ok: false; error: "not_found" };

export type DemoDetailOutcome =
  | { ok: true; failure: FailureDetailEntry }
  | { ok: false; error: "not_found" };

export interface DemoService {
  overview(): Promise<DemoOverviewOutcome>;
  detail(failureId: string): Promise<DemoDetailOutcome>;
}
