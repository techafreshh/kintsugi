/**
 * Artifact streaming route (issue #88): `GET /api/artifacts/:id` requires the
 * session guard's auth context, resolves the caller tenant's artifact, and
 * streams bytes or returns JSON 404 without leaking another tenant's data.
 */
import type { Hono } from "hono";
import { stream } from "hono/streaming";
import type { AuthContext } from "../auth/service.js";
import {
  ArtifactStore,
  DEFAULT_CONTENT_TYPE,
  type ArtifactStoreOptions,
  type OpenArtifact,
} from "../artifacts/store.js";
import { isSafeArtifactSegment } from "../artifacts/keys.js";
import type { AppEnv } from "./types.js";

export interface ArtifactReader {
  open(tenantId: string, id: string): OpenArtifact | null;
}

export interface ArtifactRouteOptions {
  store?: ArtifactReader;
  artifacts?: ArtifactReader;
  artifactStore?: ArtifactReader;
  root?: string;
  dir?: string;
  baseDir?: string;
  artifactsDir?: string;
  artifacts_dir?: string;
  env?: Record<string, string | undefined>;
}

function isArtifactReader(value: unknown): value is ArtifactReader {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { open?: unknown }).open === "function"
  );
}

function resolveRouteStore(
  input: ArtifactReader | ArtifactRouteOptions | ArtifactStoreOptions | string | undefined,
): ArtifactReader {
  if (input === undefined) return new ArtifactStore();
  if (typeof input === "string") return new ArtifactStore(input);
  if (isArtifactReader(input)) return input;
  if (typeof input === "object" && input !== null) {
    const options = input as ArtifactRouteOptions;
    if (isArtifactReader(options.store)) return options.store;
    if (isArtifactReader(options.artifacts)) return options.artifacts;
    if (isArtifactReader(options.artifactStore)) return options.artifactStore;
    return new ArtifactStore(options as ArtifactStoreOptions);
  }
  return new ArtifactStore();
}

export function registerArtifactRoutes(
  app: Hono<AppEnv>,
  storeOrOptions?: ArtifactReader | ArtifactRouteOptions | ArtifactStoreOptions | string,
): void {
  const store = resolveRouteStore(storeOrOptions);

  app.get("/api/artifacts/:id", (c) => {
    const auth = c.get("auth") as AuthContext | undefined;
    if (auth === undefined || auth === null) {
      return c.json({ error: "unauthorized" }, 401);
    }
    const id = c.req.param("id");
    if (!isSafeArtifactSegment(id)) {
      return c.json({ error: "not_found" }, 404);
    }

    const opened = store.open(auth.tenantId, id);
    if (opened === null) {
      return c.json({ error: "not_found" }, 404);
    }

    c.header("Content-Type", opened.contentType || DEFAULT_CONTENT_TYPE);
    c.header("Content-Length", String(opened.size));
    c.set("streamingResponse", true);
    return stream(c, async (streaming) => {
      const source = opened.stream;
      streaming.onAbort(() => {
        source.destroy();
      });
      try {
        for await (const chunk of source) {
          if (streaming.aborted) break;
          await streaming.write(chunk as Uint8Array);
        }
      } finally {
        if (!source.destroyed) source.destroy();
      }
    });
  });
}

/** Alias for callers that use the plural route-registration style. */
export const registerArtifactsRoutes = registerArtifactRoutes;
