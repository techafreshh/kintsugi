import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  API_CONTENT_SECURITY_POLICY,
  CONTENT_SECURITY_POLICY_HEADER,
} from "@kintsugi/shared";
import { createApp } from "../apps/server/src/app.js";
import {
  ARTIFACT_RETENTION_DAYS_ENV,
  ARTIFACTS_DIR_ENV,
  ArtifactStore,
  buildArtifactKey,
  createArtifactStore,
  createArtifactKey,
  createRetentionHandler,
  DEFAULT_RETENTION_DAYS,
  isSafeArtifactSegment,
  loadArtifactSettings,
  parseArtifactKey,
  resolveArtifactsDir,
  resolveRetentionDays,
  runRetention,
} from "../apps/server/src/artifacts/index.js";
import { main as retentionMain, parseRetentionArgs } from "../apps/server/src/artifacts/retention-cli.js";
import type {
  AuthContext,
  AuthService,
  LoginInput,
  LoginResult,
} from "../apps/server/src/auth/service.js";

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TOKEN_A = "tok-tenant-a";
const TOKEN_B = "tok-tenant-b";

const CONTEXT_A: AuthContext = { tenantId: TENANT_A, userId: USER_A, role: "owner" };
const CONTEXT_B: AuthContext = { tenantId: TENANT_B, userId: USER_B, role: "member" };

class TwoTenantAuth implements AuthService {
  async login(_input: LoginInput): Promise<LoginResult | null> {
    return null;
  }

  async verifySession(token: string): Promise<AuthContext | null> {
    if (token === TOKEN_A) return CONTEXT_A;
    if (token === TOKEN_B) return CONTEXT_B;
    return null;
  }

  async logout(_token: string, _tenantId: string): Promise<void> {
    return undefined;
  }
}

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kintsugi-artifacts-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function cookie(token: string): Record<string, string> {
  return { cookie: `theme=dark; kintsugi_session=${token}` };
}

describe("artifact keys and segments", () => {
  it("builds and parses tenant-prefixed opaque keys", () => {
    const key = buildArtifactKey(TENANT_A, "artifact-1");
    expect(key).toBe(`tenant/${TENANT_A}/artifact-1`);
    expect(key.startsWith(`tenant/${TENANT_A}/`)).toBe(true);
    expect(createArtifactKey(TENANT_A, "artifact-1")).toBe(key);
    expect(parseArtifactKey(key)).toEqual({ tenantId: TENANT_A, artifactId: "artifact-1" });
  });

  it("rejects traversal and invalid segments", () => {
    for (const bad of ["", ".", "..", "../escape", "a/b", ".hidden", "has space", "x".repeat(129)]) {
      expect(isSafeArtifactSegment(bad), bad).toBe(false);
      expect(() => buildArtifactKey(bad, "artifact")).toThrow();
    }
    expect(() => buildArtifactKey(TENANT_A, "../escape")).toThrow();
    expect(parseArtifactKey(`tenant/${TENANT_A}/../escape`)).toBeNull();
    expect(parseArtifactKey(`other/${TENANT_A}/artifact-1`)).toBeNull();
    expect(parseArtifactKey(`tenant/${TENANT_A}`)).toBeNull();
    expect(parseArtifactKey(`tenant/${TENANT_A}/a/b`)).toBeNull();
  });
});

describe("artifact config", () => {
  it("resolves configured dirs and falls back when blank", () => {
    expect(resolveArtifactsDir({}, "/work")).toBe("/work/data/artifacts");
    expect(resolveArtifactsDir({ [ARTIFACTS_DIR_ENV]: "  " }, "/work")).toBe(
      "/work/data/artifacts",
    );
    expect(resolveArtifactsDir({ [ARTIFACTS_DIR_ENV]: " /tmp/artifacts " }, "/work")).toBe(
      "/tmp/artifacts",
    );
    expect(resolveArtifactsDir({ [ARTIFACTS_DIR_ENV]: "relative/artifacts" }, "/work")).toBe(
      "/work/relative/artifacts",
    );
  });

  it("resolves retention days with primary, fallback, invalid, and zero semantics", () => {
    expect(resolveRetentionDays({})).toBe(DEFAULT_RETENTION_DAYS);
    expect(resolveRetentionDays({ [ARTIFACT_RETENTION_DAYS_ENV]: " 0 " })).toBe(0);
    expect(resolveRetentionDays({ [ARTIFACT_RETENTION_DAYS_ENV]: " 7 " })).toBe(7);
    expect(resolveRetentionDays({ [ARTIFACT_RETENTION_DAYS_ENV]: "nope" })).toBe(30);
    expect(resolveRetentionDays({ [ARTIFACT_RETENTION_DAYS_ENV]: "-3" })).toBe(30);
    expect(
      resolveRetentionDays({ [ARTIFACT_RETENTION_DAYS_ENV]: "", RETENTION_DAYS: "12" }),
    ).toBe(12);
    expect(loadArtifactSettings({ [ARTIFACTS_DIR_ENV]: "/tmp/a", [ARTIFACT_RETENTION_DAYS_ENV]: "5" })).toEqual({
      artifactsDir: "/tmp/a",
      retentionDays: 5,
    });
  });

  it("constructs stores from root strings, options, and env records", () => {
    const root = makeTempDir();
    expect(new ArtifactStore(root).root).toBe(root);
    expect(createArtifactStore({ root }).root).toBe(root);
    expect(new ArtifactStore({ env: { [ARTIFACTS_DIR_ENV]: root } }).root).toBe(root);
    expect(new ArtifactStore({ [ARTIFACTS_DIR_ENV]: root } as Record<string, string>).root).toBe(root);
    expect(
      new ArtifactStore({ root, retentionDays: 0 }).retentionDays,
    ).toBe(0);
  });
});

describe("ArtifactStore", () => {
  it("stores under tenant/<tenant_id>/ and hides absolute paths in metadata", () => {
    const root = makeTempDir();
    const store = new ArtifactStore({ root });
    const stored = store.store({
      tenantId: TENANT_A,
      data: "captured-payload",
      contentType: "application/json",
    });

    expect(stored.key.startsWith(`tenant/${TENANT_A}/`)).toBe(true);
    expect(stored.objectKey).toBe(stored.key);
    expect(stored.tenantId).toBe(TENANT_A);
    expect(stored.size).toBe(Buffer.byteLength("captured-payload"));
    expect(stored.contentType).toBe("application/json");
    expect(existsSync(join(root, stored.key))).toBe(true);
    expect(JSON.stringify(stored)).not.toContain(root);
    expect(stored.key.split("/")).toHaveLength(3);
  });

  it("persists content type across store instances and cleans it up on overwrite and delete", async () => {
    const root = makeTempDir();
    const store = new ArtifactStore({ root });
    const stored = store.store({
      tenantId: TENANT_A,
      id: "json-artifact",
      data: { ok: true },
      contentType: "application/json",
    });
    expect(stored.contentType).toBe("application/json");

    const fresh = new ArtifactStore({ root });
    const sidecarPath = join(root, "tenant", TENANT_A, ".meta", "json-artifact");
    expect(existsSync(sidecarPath)).toBe(true);
    expect(fresh.stat(TENANT_A, stored.id)?.contentType).toBe("application/json");
    expect(fresh.stat(stored.key)?.contentType).toBe("application/json");
    expect(fresh.get(TENANT_A, stored.id)?.contentType).toBe("application/json");
    expect(fresh.list(TENANT_A)).toHaveLength(1);
    expect(fresh.list(TENANT_A)[0]?.contentType).toBe("application/json");
    expect(fresh.list().map((item) => item.id)).toEqual(["json-artifact"]);

    const opened = fresh.open(TENANT_A, stored.id);
    expect(opened?.contentType).toBe("application/json");
    if (opened === null) throw new Error("expected artifact stream");
    const chunks: Buffer[] = [];
    opened.stream.on("data", (chunk: string | Buffer) => chunks.push(Buffer.from(chunk)));
    await new Promise<void>((resolvePromise, reject) => {
      opened.stream.on("error", reject);
      opened.stream.on("end", () => resolvePromise());
    });
    expect(Buffer.concat(chunks).toString("utf8")).toBe('{"ok":true}');

    const overwritten = fresh.store({
      tenantId: TENANT_A,
      id: "json-artifact",
      data: "plain text now",
      content_type: "text/plain",
    });
    expect(overwritten.contentType).toBe("text/plain");
    expect(new ArtifactStore({ root }).stat(TENANT_A, "json-artifact")?.contentType).toBe(
      "text/plain",
    );

    expect(fresh.delete(TENANT_A, "json-artifact")).toBe(true);
    expect(existsSync(sidecarPath)).toBe(false);
    expect(existsSync(join(root, "tenant", TENANT_A, "json-artifact"))).toBe(false);
    expect(fresh.stat(TENANT_A, "json-artifact")).toBeNull();
  });

  it("falls back to the default content type for legacy or corrupt metadata", async () => {
    const root = makeTempDir();
    const tenantDir = join(root, "tenant", TENANT_A);
    mkdirSync(tenantDir, { recursive: true });
    writeFileSync(join(tenantDir, "legacy-artifact"), "legacy-bytes");
    const store = new ArtifactStore({ root });

    expect(store.stat(TENANT_A, "legacy-artifact")?.contentType).toBe(
      "application/octet-stream",
    );
    expect(store.get(TENANT_A, "legacy-artifact")?.contentType).toBe(
      "application/octet-stream",
    );
    expect(store.list(TENANT_A)[0]?.contentType).toBe("application/octet-stream");
    const legacyOpen = store.open(TENANT_A, "legacy-artifact");
    expect(legacyOpen?.contentType).toBe("application/octet-stream");
    if (legacyOpen === null) throw new Error("expected legacy artifact stream");
    const legacyChunks: Buffer[] = [];
    legacyOpen.stream.on("data", (chunk: string | Buffer) =>
      legacyChunks.push(Buffer.from(chunk)),
    );
    await new Promise<void>((resolvePromise, reject) => {
      legacyOpen.stream.on("error", reject);
      legacyOpen.stream.on("end", () => resolvePromise());
    });
    expect(Buffer.concat(legacyChunks).toString("utf8")).toBe("legacy-bytes");

    const stored = store.store({
      tenantId: TENANT_A,
      id: "corrupt-artifact",
      data: "{}",
      contentType: "application/json",
    });
    const metaDir = join(tenantDir, ".meta");
    writeFileSync(join(metaDir, "corrupt-artifact"), "{not-json");
    expect(store.stat(TENANT_A, stored.id)?.contentType).toBe("application/octet-stream");
    expect(store.get(TENANT_A, stored.id)?.contentType).toBe("application/octet-stream");
    expect(
      store.list(TENANT_A).every((item) => item.contentType === "application/octet-stream"),
    ).toBe(true);

    writeFileSync(join(metaDir, "corrupt-artifact"), JSON.stringify({ contentType: "  " }));
    expect(store.stat(TENANT_A, stored.id)?.contentType).toBe("application/octet-stream");
  });

  it("supports positional store input, custom ids, deterministic createdAt, and JSON payloads", () => {
    const root = makeTempDir();
    const store = new ArtifactStore(root);
    const createdAt = new Date("2024-01-01T00:00:00.000Z");
    const stored = store.store(TENANT_A, { hello: "world" }, {
      id: "artifact-json",
      createdAt,
    });

    expect(stored.id).toBe("artifact-json");
    expect(stored.key).toBe(`tenant/${TENANT_A}/artifact-json`);
    expect(stored.createdAt).toBe(createdAt.toISOString());
    expect(store.read(TENANT_A, "artifact-json")?.toString("utf8")).toBe('{"hello":"world"}');
    expect(store.stat(stored.key)?.tenantId).toBe(TENANT_A);
  });

  it("round-trips bytes through read, get, and open and lists only the tenant's files", () => {
    const root = makeTempDir();
    const store = new ArtifactStore(root);
    const a = store.store({ tenantId: TENANT_A, data: Buffer.from([1, 2, 3]) });
    const b = store.store({ tenantId: TENANT_B, data: "other-tenant" });

    expect([...(store.read(TENANT_A, a.id) ?? [])]).toEqual([1, 2, 3]);
    expect([...(store.get(TENANT_A, a.id)?.data ?? [])]).toEqual([1, 2, 3]);
    expect(store.exists(TENANT_A, a.id)).toBe(true);
    expect(store.exists(TENANT_A, b.id)).toBe(false);
    expect(store.list(TENANT_A).map((item) => item.key)).toEqual([a.key]);
    expect(store.list(TENANT_B).map((item) => item.key)).toEqual([b.key]);
    expect(store.list()).toHaveLength(2);

    return new Promise<void>((resolve, reject) => {
      const opened = store.open(TENANT_A, a.id);
      if (opened === null) {
        reject(new Error("expected artifact stream"));
        return;
      }
      const chunks: Buffer[] = [];
      opened.stream.on("data", (chunk: string | Buffer) => chunks.push(Buffer.from(chunk)));
      opened.stream.on("error", reject);
      opened.stream.on("end", () => {
        expect([...Buffer.concat(chunks)]).toEqual([1, 2, 3]);
        expect(opened.key).toBe(a.key);
        resolve();
      });
    });
  });

  it("deletes artifacts and rejects traversal reads/deletes", () => {
    const root = makeTempDir();
    const store = new ArtifactStore(root);
    const stored = store.store({ tenantId: TENANT_A, data: "bye" });
    expect(store.delete(TENANT_A, stored.id)).toBe(true);
    expect(store.delete(TENANT_A, stored.id)).toBe(false);
    expect(store.open(TENANT_A, stored.id)).toBeNull();
    expect(store.read("..", "escape")).toBeNull();
    expect(store.delete("../escape", "id")).toBe(false);
    expect(() => store.store({ tenantId: "../escape", data: "x" })).toThrow();
    expect(() => store.store({ tenantId: TENANT_A, data: "x", id: "../escape" })).toThrow();
    expect(existsSync(join(root, "..", "escape"))).toBe(false);
  });
});

describe("artifact retention", () => {
  it("deletes only artifacts older than the cutoff and reports counts", () => {
    const root = makeTempDir();
    const store = new ArtifactStore({ root, retentionDays: 5 });
    const now = new Date("2024-02-01T00:00:00.000Z");
    const oldDate = new Date("2024-01-10T00:00:00.000Z");
    const freshDate = new Date("2024-01-30T00:00:00.000Z");
    const old = store.store({ tenantId: TENANT_A, data: "old", createdAt: oldDate });
    const fresh = store.store({ tenantId: TENANT_B, data: "fresh", createdAt: freshDate });

    const result = runRetention(store, { now });
    expect(result).toEqual({
      scanned: 2,
      deleted: 1,
      kept: 1,
      cutoff: new Date(now.getTime() - 5 * 86_400_000).toISOString(),
      retentionDays: 5,
    });
    expect(result.deleted).toBeGreaterThanOrEqual(1);
    expect(store.exists(TENANT_A, old.id)).toBe(false);
    expect(store.exists(TENANT_B, fresh.id)).toBe(true);
  });

  it("returns zero counts when the artifacts directory is absent", () => {
    const root = join(makeTempDir(), "missing");
    const result = runRetention({ root, days: 1, now: new Date("2024-02-01T00:00:00Z") });
    expect(result).toEqual({
      scanned: 0,
      deleted: 0,
      kept: 0,
      cutoff: new Date("2024-01-31T00:00:00.000Z").toISOString(),
      retentionDays: 1,
    });
  });

  it("resolves env-configured root and days", () => {
    const root = makeTempDir();
    const store = new ArtifactStore({ root });
    const old = store.store({
      tenantId: TENANT_A,
      data: "old",
      createdAt: new Date("2023-01-01T00:00:00.000Z"),
    });
    const env = {
      [ARTIFACTS_DIR_ENV]: root,
      [ARTIFACT_RETENTION_DAYS_ENV]: "3",
    };
    const result = runRetention(env, { now: new Date("2024-01-01T00:00:00.000Z") });
    expect(result.deleted).toBe(1);
    expect(result.retentionDays).toBe(3);
    expect(store.exists(TENANT_A, old.id)).toBe(false);
  });

  it("wraps retention as a handler accepting option overrides and pg-boss job arrays", () => {
    const root = makeTempDir();
    const store = new ArtifactStore({ root });
    const old = store.store({
      tenantId: TENANT_A,
      data: "old",
      createdAt: new Date("2024-01-01T00:00:00.000Z"),
    });
    const handler = createRetentionHandler(store);
    const kept = handler({ days: 30, now: new Date("2024-01-02T00:00:00.000Z") });
    expect(kept.deleted).toBe(0);
    expect(store.exists(TENANT_A, old.id)).toBe(true);

    const deleted = handler([
      { data: { days: 0, now: new Date("2024-01-03T00:00:00.000Z") } },
    ]);
    expect(deleted.deleted).toBe(1);
    expect(store.exists(TENANT_A, old.id)).toBe(false);
  });

  it("parses CLI flags and prints one compact JSON result line", () => {
    const root = makeTempDir();
    const store = new ArtifactStore({ root });
    store.store({
      tenantId: TENANT_A,
      data: "old",
      createdAt: new Date("2023-01-01T00:00:00.000Z"),
    });
    expect(parseRetentionArgs(["--days", "4", "--root", root])).toEqual({
      days: 4,
      root,
    });
    expect(parseRetentionArgs(["--days=0"])).toEqual({ days: 0 });
    expect(() => parseRetentionArgs(["--days", "nope"])).toThrow(/invalid --days/);

    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      lines.push(String(line));
    });
    const result = retentionMain(["--days", "7"], {
      [ARTIFACTS_DIR_ENV]: root,
    });
    expect(result.deleted).toBe(1);
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain("\n");
    expect(JSON.parse(lines[0] as string)).toMatchObject({
      scanned: 1,
      deleted: 1,
      kept: 0,
      retentionDays: 7,
    });
  });
});

describe("GET /api/artifacts/:id", () => {
  function makeArtifactApp(): {
    app: ReturnType<typeof createApp>;
    store: ArtifactStore;
    artifactId: string;
    bytes: Buffer;
  } {
    const root = makeTempDir();
    const store = new ArtifactStore({ root });
    const bytes = Buffer.from("tenant-a-payload");
    const stored = store.store({
      tenantId: TENANT_A,
      data: bytes,
      contentType: "application/octet-stream",
    });
    const app = createApp({ auth: new TwoTenantAuth(), artifacts: store });
    return { app, store, artifactId: stored.id, bytes };
  }

  it("returns 401 JSON with CSP when no session is present", async () => {
    const { app, artifactId } = makeArtifactApp();
    const res = await app.request(`/api/artifacts/${artifactId}`);
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(API_CONTENT_SECURITY_POLICY);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  it("streams a JSON artifact with its stored application/json content type", async () => {
    const root = makeTempDir();
    const store = new ArtifactStore({ root });
    const body = '{"ok":true}';
    const stored = store.store({
      tenantId: TENANT_A,
      data: body,
      contentType: "application/json",
    });
    const app = createApp({ auth: new TwoTenantAuth(), artifacts: store });

    const res = await app.request(`/api/artifacts/${stored.id}`, {
      headers: cookie(TOKEN_A),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("content-length")).toBe(String(Buffer.byteLength(body)));
    expect(await res.text()).toBe(body);
  });

  it("streams the caller tenant's artifact bytes with content headers and CSP", async () => {
    const { app, artifactId, bytes } = makeArtifactApp();
    const res = await app.request(`/api/artifacts/${artifactId}`, {
      headers: cookie(TOKEN_A),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/octet-stream");
    expect(res.headers.get("content-length")).toBe(String(bytes.length));
    expect(res.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(API_CONTENT_SECURITY_POLICY);
    expect(Buffer.from(await res.arrayBuffer()).toString("utf8")).toBe(bytes.toString("utf8"));
  });

  it("returns 404 JSON for another tenant's artifact id", async () => {
    const { app, artifactId } = makeArtifactApp();
    const res = await app.request(`/api/artifacts/${artifactId}`, {
      headers: cookie(TOKEN_B),
    });
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(API_CONTENT_SECURITY_POLICY);
    expect(await res.json()).toEqual({ error: "not_found" });
  });

  it("returns 404 JSON for unknown and invalid artifact ids", async () => {
    const { app } = makeArtifactApp();
    for (const id of ["does-not-exist", "bad%20id", "..%2Fescape"]) {
      const res = await app.request(`/api/artifacts/${id}`, {
        headers: cookie(TOKEN_A),
      });
      expect(res.status, id).toBe(404);
      expect(res.headers.get("content-type")).toContain("application/json");
      expect(await res.json()).toEqual({ error: "not_found" });
    }
  });

  it("streams a real file written directly under the tenant prefix", async () => {
    const root = makeTempDir();
    const store = new ArtifactStore({ root });
    const fileDir = join(root, "tenant", TENANT_A);
    mkdirSync(fileDir, { recursive: true });
    const filePath = join(fileDir, "direct-artifact");
    const content = "written-directly";
    // Use the store first to keep byte-writing consistent, then overwrite by path.
    store.store({ tenantId: TENANT_A, id: "direct-artifact", data: "" });
    const app = createApp({ auth: new TwoTenantAuth(), artifactStore: store });
    writeFileSync(filePath, content);

    const res = await app.request("/api/artifacts/direct-artifact", {
      headers: cookie(TOKEN_A),
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(content);
    expect(readFileSync(filePath, "utf8")).toBe(content);
  });
});

describe("artifact symlink containment", () => {
  const OUTSIDE_BYTES = "outside-secret-bytes";

  function makeOutsideArtifact(name = "artifact-1"): {
    outsideDir: string;
    filePath: string;
  } {
    const outsideDir = makeTempDir();
    const filePath = join(outsideDir, name);
    writeFileSync(filePath, OUTSIDE_BYTES);
    return { outsideDir, filePath };
  }

  function assertRejected(store: ArtifactStore, tenantId: string, artifactId: string): void {
    const key = `tenant/${tenantId}/${artifactId}`;
    const inputs: Array<[string, string?]> = [
      [tenantId, artifactId],
      [key],
    ];
    for (const [tenantOrKey, id] of inputs) {
      expect(store.open(tenantOrKey, id)).toBeNull();
      expect(store.read(tenantOrKey, id)).toBeNull();
      expect(store.get(tenantOrKey, id)).toBeNull();
      expect(store.stat(tenantOrKey, id)).toBeNull();
      expect(store.exists(tenantOrKey, id)).toBe(false);
      expect(store.delete(tenantOrKey, id)).toBe(false);
    }
  }

  it("rejects a symlinked tenant directory pointing outside the root", () => {
    const root = makeTempDir();
    const { outsideDir, filePath } = makeOutsideArtifact("artifact-1");
    mkdirSync(join(root, "tenant"), { recursive: true });
    symlinkSync(outsideDir, join(root, "tenant", TENANT_A), "dir");
    const store = new ArtifactStore({ root });

    assertRejected(store, TENANT_A, "artifact-1");
    expect(store.list()).toEqual([]);
    expect(store.list(TENANT_A)).toEqual([]);
    expect(readFileSync(filePath, "utf8")).toBe(OUTSIDE_BYTES);
  });

  it("rejects a symlinked tenant prefix directory pointing outside the root", () => {
    const root = makeTempDir();
    const outsideTenantRoot = makeTempDir();
    mkdirSync(join(outsideTenantRoot, TENANT_A), { recursive: true });
    const filePath = join(outsideTenantRoot, TENANT_A, "artifact-1");
    writeFileSync(filePath, OUTSIDE_BYTES);
    symlinkSync(outsideTenantRoot, join(root, "tenant"), "dir");
    const store = new ArtifactStore({ root });

    assertRejected(store, TENANT_A, "artifact-1");
    expect(store.list()).toEqual([]);
    expect(readFileSync(filePath, "utf8")).toBe(OUTSIDE_BYTES);
  });

  it("blocks cross-tenant aliasing through a symlinked tenant directory", () => {
    const root = makeTempDir();
    const store = new ArtifactStore({ root });
    const stored = store.store({ tenantId: TENANT_B, data: "tenant-b-only" });
    symlinkSync(join(root, "tenant", TENANT_B), join(root, "tenant", TENANT_A), "dir");

    assertRejected(store, TENANT_A, stored.id);
    expect(store.read(TENANT_B, stored.id)?.toString("utf8")).toBe("tenant-b-only");
    expect(existsSync(join(root, "tenant", TENANT_B, stored.id))).toBe(true);
  });

  it("rejects a symlinked artifact file and refuses to overwrite its outside target", () => {
    const root = makeTempDir();
    const { filePath } = makeOutsideArtifact("artifact-1");
    const tenantDir = join(root, "tenant", TENANT_A);
    mkdirSync(tenantDir, { recursive: true });
    symlinkSync(filePath, join(tenantDir, "artifact-1"), "file");
    const store = new ArtifactStore({ root });

    assertRejected(store, TENANT_A, "artifact-1");
    expect(() =>
      store.store({ tenantId: TENANT_A, id: "artifact-1", data: "overwrite" }),
    ).toThrow("artifact path escapes root");
    expect(readFileSync(filePath, "utf8")).toBe(OUTSIDE_BYTES);
  });

  it("refuses to store into a symlinked tenant directory and leaves the outside directory untouched", () => {
    const root = makeTempDir();
    const outsideDir = makeTempDir();
    mkdirSync(join(root, "tenant"), { recursive: true });
    symlinkSync(outsideDir, join(root, "tenant", TENANT_A), "dir");
    const store = new ArtifactStore({ root });

    expect(() =>
      store.store({ tenantId: TENANT_A, id: "new-artifact", data: "blocked" }),
    ).toThrow("artifact path escapes root");
    expect(existsSync(join(outsideDir, "new-artifact"))).toBe(false);
  });

  it("allows a symlinked configured root while keeping artifact operations contained", async () => {
    const realRoot = makeTempDir();
    const linkRoot = join(makeTempDir(), "artifact-root");
    symlinkSync(realRoot, linkRoot, "dir");
    const store = new ArtifactStore({ root: linkRoot });
    const stored = store.store({ tenantId: TENANT_A, data: "through-link" });

    expect(store.read(TENANT_A, stored.id)?.toString("utf8")).toBe("through-link");
    expect(store.exists(stored.key)).toBe(true);
    const opened = store.open(TENANT_A, stored.id);
    expect(opened).not.toBeNull();
    const chunks: Buffer[] = [];
    await new Promise<void>((resolvePromise, reject) => {
      opened!.stream.on("data", (chunk: string | Buffer) => chunks.push(Buffer.from(chunk)));
      opened!.stream.on("error", reject);
      opened!.stream.on("end", () => resolvePromise());
    });
    expect(Buffer.concat(chunks).toString("utf8")).toBe("through-link");
    expect(store.delete(TENANT_A, stored.id)).toBe(true);
    expect(store.read(TENANT_A, stored.id)).toBeNull();
  });

  it("ignores a symlinked sidecar and never deletes its outside target", () => {
    const root = makeTempDir();
    const store = new ArtifactStore({ root });
    const stored = store.store({
      tenantId: TENANT_A,
      id: "artifact-1",
      data: "{}",
      contentType: "application/json",
    });
    const outsideDir = makeTempDir();
    const outsideMeta = join(outsideDir, "artifact-1");
    writeFileSync(outsideMeta, JSON.stringify({ contentType: "text/html" }));
    const sidecarPath = join(root, "tenant", TENANT_A, ".meta", stored.id);
    rmSync(sidecarPath);
    symlinkSync(outsideMeta, sidecarPath, "file");

    expect(store.stat(TENANT_A, stored.id)?.contentType).toBe("application/octet-stream");
    expect(store.delete(TENANT_A, stored.id)).toBe(true);
    expect(existsSync(outsideMeta)).toBe(true);
    expect(readFileSync(outsideMeta, "utf8")).toBe(JSON.stringify({ contentType: "text/html" }));
  });

  it("refuses to store through a symlinked .meta directory and leaves the outside dir untouched", () => {
    const root = makeTempDir();
    const outsideDir = makeTempDir();
    const tenantDir = join(root, "tenant", TENANT_A);
    mkdirSync(tenantDir, { recursive: true });
    symlinkSync(outsideDir, join(tenantDir, ".meta"), "dir");
    const store = new ArtifactStore({ root });

    expect(() =>
      store.store({
        tenantId: TENANT_A,
        id: "artifact-1",
        data: '{"ok":true}',
        contentType: "application/json",
      }),
    ).toThrow("artifact metadata path escapes root");
    expect(existsSync(join(outsideDir, "artifact-1"))).toBe(false);
  });

  it("leaves old outside artifacts untouched when retention scans a symlinked tenant directory", () => {
    const root = makeTempDir();
    const { outsideDir, filePath } = makeOutsideArtifact("old-artifact");
    const oldDate = new Date("2024-01-01T00:00:00.000Z");
    utimesSync(filePath, oldDate, oldDate);
    mkdirSync(join(root, "tenant"), { recursive: true });
    symlinkSync(outsideDir, join(root, "tenant", TENANT_A), "dir");

    const result = runRetention({ root, days: 5, now: new Date("2024-02-01T00:00:00.000Z") });
    expect(result).toMatchObject({ scanned: 0, deleted: 0, kept: 0 });
    expect(readFileSync(filePath, "utf8")).toBe(OUTSIDE_BYTES);
  });

  it("returns 404 for GET /api/artifacts/:id behind a symlinked tenant directory", async () => {
    const root = makeTempDir();
    const { outsideDir } = makeOutsideArtifact("outside-artifact");
    mkdirSync(join(root, "tenant"), { recursive: true });
    symlinkSync(outsideDir, join(root, "tenant", TENANT_A), "dir");
    const store = new ArtifactStore({ root });
    const app = createApp({ auth: new TwoTenantAuth(), artifacts: store });

    const res = await app.request("/api/artifacts/outside-artifact", {
      headers: cookie(TOKEN_A),
    });
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = await res.text();
    expect(body).not.toContain(OUTSIDE_BYTES);
    expect(JSON.parse(body)).toEqual({ error: "not_found" });
  });
});
