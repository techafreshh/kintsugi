/**
 * Overview HTTP route (issue #412): authenticated tenant-scoped dashboard
 * aggregate. Handlers only require a session, delegate aggregation to the
 * overview service, and shape snake_case responses with compatibility
 * aliases plus `Cache-Control: no-store`.
 */
import type { Context, Hono } from "hono";
import type { AuthContext } from "../auth/service.js";
import type {
  OverviewCounters,
  OverviewData,
  OverviewFailureItem,
  OverviewInstance,
  OverviewService,
  OverviewTopWorkflow,
} from "../overview/index.js";
import type { AppEnv } from "./types.js";

function requireAuth(c: Context<AppEnv>): AuthContext | null {
  const auth = c.get("auth") as AuthContext | undefined;
  return auth === undefined || auth === null ? null : auth;
}

function serializeCounters(counters: OverviewCounters): Record<string, unknown> {
  return {
    failures_24h: counters.failures24h,
    failures24h: counters.failures24h,
    failures_7d: counters.failures7d,
    failures7d: counters.failures7d,
    fix_ready: counters.fixReady,
    fixReady: counters.fixReady,
    replay_passed: counters.replayPassed,
    replayPassed: counters.replayPassed,
    replay_total: counters.replayTotal,
    replayTotal: counters.replayTotal,
    verified: counters.verified,
    mttr_minutes: counters.mttrMinutes,
    mttrMinutes: counters.mttrMinutes,
    mttr_ms: counters.mttrMs,
    mttrMs: counters.mttrMs,
  };
}

function serializeTopWorkflow(
  workflow: OverviewTopWorkflow,
): Record<string, unknown> {
  return {
    workflow_id: workflow.workflowId,
    workflowId: workflow.workflowId,
    name: workflow.name,
    failures: workflow.failures,
    count: workflow.failures,
  };
}

function serializeFailureItem(
  item: OverviewFailureItem,
): Record<string, unknown> {
  return {
    id: item.id,
    instance_id: item.instanceId,
    instanceId: item.instanceId,
    workflow_id: item.workflowId,
    workflowId: item.workflowId,
    workflow_name: item.workflowName,
    workflowName: item.workflowName,
    status: item.status,
    error_message: item.errorMessage,
    errorMessage: item.errorMessage,
    created_at: item.createdAt,
    createdAt: item.createdAt,
    updated_at: item.updatedAt,
    updatedAt: item.updatedAt,
  };
}

function serializeInstance(
  instance: OverviewInstance,
): Record<string, unknown> {
  return {
    id: instance.id,
    label: instance.label,
    name: instance.label,
    status: instance.status,
    health_status: instance.healthStatus,
    healthStatus: instance.healthStatus,
  };
}

export function serializeOverview(
  overview: OverviewData,
): Record<string, unknown> {
  const counters = serializeCounters(overview.counters);
  return {
    ok: true,
    generated_at: overview.generatedAt,
    generatedAt: overview.generatedAt,
    instance_id: overview.instanceId,
    instanceId: overview.instanceId,
    counters,
    failures_24h: overview.counters.failures24h,
    failures_7d: overview.counters.failures7d,
    fix_ready: overview.counters.fixReady,
    replay_passed: overview.counters.replayPassed,
    replay_total: overview.counters.replayTotal,
    verified: overview.counters.verified,
    mttr_minutes: overview.counters.mttrMinutes,
    mttr_ms: overview.counters.mttrMs,
    top_workflows: overview.topWorkflows.map(serializeTopWorkflow),
    recent: overview.recent.map(serializeFailureItem),
    inbox: overview.inbox.map(serializeFailureItem),
    instances: overview.instances.map(serializeInstance),
  };
}

export function registerOverviewRoutes(
  app: Hono<AppEnv>,
  overview: OverviewService,
): void {
  app.get("/api/overview", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const outcome = await overview.get(auth.tenantId, c.req.query());
    if (!outcome.ok) return c.json({ error: "invalid_request" }, 400);
    c.header("Cache-Control", "no-store");
    return c.json(serializeOverview(outcome.overview), 200);
  });
}
