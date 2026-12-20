/**
 * Replay HTTP routes (issue #97): authenticated `POST /api/patches/:id/replay`
 * queues a replay report and returns 202, plus latest/list/by-id report reads.
 * Handlers parse/shape HTTP only; replay rules and persistence live in
 * `replay/` and `db/replay-repository.ts`.
 */
import type { Context, Hono } from "hono";
import type { AuthContext } from "../auth/service.js";
import { isFailureId } from "../failures/index.js";
import type { ReplayRecord, ReplayService } from "../replay/index.js";
import { serializeReplay } from "./replay-view.js";
import type { AppEnv } from "./types.js";

type BodyRead =
  | { ok: true; supplied: false; value: Record<string, unknown> }
  | { ok: true; supplied: true; value: Record<string, unknown> }
  | { ok: false };

function requireAuth(c: Context<AppEnv>): AuthContext | null {
  const auth = c.get("auth") as AuthContext | undefined;
  return auth === undefined || auth === null ? null : auth;
}

async function readOptionalJsonObject(c: Context<AppEnv>): Promise<BodyRead> {
  let text: string;
  try {
    text = await c.req.text();
  } catch {
    return { ok: false };
  }
  if (text.trim() === "") {
    return { ok: true, supplied: false, value: {} };
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return { ok: false };
    }
    return {
      ok: true,
      supplied: true,
      value: parsed as Record<string, unknown>,
    };
  } catch {
    return { ok: false };
  }
}

function reportEnvelope(replay: ReplayRecord): Record<string, unknown> {
  const serialized = serializeReplay(replay);
  return {
    ok: true,
    ...serialized,
    replay: serialized,
    report: serialized,
  };
}

export function registerReplayRoutes(
  app: Hono<AppEnv>,
  replayService: ReplayService,
): void {
  app.post("/api/patches/:id/replay", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const patchId = c.req.param("id");
    if (patchId === undefined || !isFailureId(patchId)) {
      return c.json({ error: "not_found" }, 404);
    }
    const body = await readOptionalJsonObject(c);
    if (!body.ok) return c.json({ error: "invalid_request" }, 400);

    if (
      body.supplied &&
      Object.hasOwn(body.value, "assertions") &&
      body.value.assertions !== undefined &&
      body.value.assertions !== null &&
      !Array.isArray(body.value.assertions)
    ) {
      return c.json({ error: "invalid_request" }, 400);
    }
    if (
      body.supplied &&
      Object.hasOwn(body.value, "expectations") &&
      body.value.expectations !== undefined &&
      body.value.expectations !== null &&
      !Array.isArray(body.value.expectations)
    ) {
      return c.json({ error: "invalid_request" }, 400);
    }

    const outcome = await replayService.enqueue({
      tenantId: auth.tenantId,
      patchId,
      strategy: body.value.strategy,
      runnerType: body.value.runnerType,
      runner_type: body.value.runner_type,
      assertions: body.value.assertions,
      expectations: body.value.expectations,
      body: body.supplied ? body.value : undefined,
    });
    if (outcome.status === "not_found") {
      return c.json({ error: "not_found" }, 404);
    }
    if (outcome.status === "invalid_status") {
      return c.json(
        {
          error: "invalid_status",
          status: outcome.currentStatus,
          current_status: outcome.currentStatus,
        },
        409,
      );
    }
    if (outcome.status === "approval_required") {
      return c.json({ error: "approval_required" }, 409);
    }
    if (outcome.status === "evaluation_trigger_missing") {
      return c.json(
        {
          error: "evaluation_trigger_missing",
          detail: "workflow has no configured evaluation trigger",
        },
        409,
      );
    }
    if (outcome.status === "invalid_request" || outcome.status === "invalid_strategy") {
      return c.json(
        outcome.status === "invalid_request" && outcome.error !== undefined
          ? { error: "invalid_request", detail: outcome.error }
          : { error: "invalid_request" },
        400,
      );
    }
    if (outcome.status === "enqueue_failed") {
      return c.json({ error: "enqueue_failed" }, 503);
    }
    return c.json(reportEnvelope(outcome.replay), 202);
  });

  app.get("/api/patches/:id/replay", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const patchId = c.req.param("id");
    if (patchId === undefined || !isFailureId(patchId)) {
      return c.json({ error: "not_found" }, 404);
    }
    const replay = await replayService.latestForPatch(auth.tenantId, patchId);
    if (replay === null) return c.json({ error: "not_found" }, 404);
    return c.json(reportEnvelope(replay), 200);
  });

  app.get("/api/patches/:id/replays", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const patchId = c.req.param("id");
    if (patchId === undefined || !isFailureId(patchId)) {
      return c.json({ error: "not_found" }, 404);
    }
    const replays = await replayService.listForPatch(auth.tenantId, patchId);
    return c.json(
      {
        ok: true,
        replays: replays.map((replay) => serializeReplay(replay)),
      },
      200,
    );
  });

  app.get("/api/replays/:id", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const replayId = c.req.param("id");
    if (replayId === undefined || !isFailureId(replayId)) {
      return c.json({ error: "not_found" }, 404);
    }
    const replay = await replayService.get(auth.tenantId, replayId);
    if (replay === null) return c.json({ error: "not_found" }, 404);
    return c.json(reportEnvelope(replay), 200);
  });
}
