import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildDemoFixture } from "../apps/server/src/demo/fixture.js";
import {
  DEMO_DIAGNOSIS_DIAGNOSED_ID,
  DEMO_DIAGNOSIS_PATCHED_ID,
  DEMO_DIAGNOSIS_VERIFIED_ID,
  DEMO_FAILURE_DIAGNOSED_ID,
  DEMO_FAILURE_PATCHED_ID,
  DEMO_FAILURE_VERIFIED_ID,
  DEMO_INSTANCE_ID,
  DEMO_PATCH_PATCHED_ID,
  DEMO_PATCH_VERIFIED_ID,
  DEMO_REPLAY_PATCHED_ID,
  DEMO_REPLAY_VERIFIED_ID,
  DEMO_TENANT_ID,
  DEMO_TENANT_NAME,
  DEMO_TENANT_SLUG,
  isPublicDemoPath,
} from "../apps/server/src/demo/ids.js";
import { createDemoSeeder } from "../apps/server/src/demo/seeder.js";
import type {
  DemoFixture,
  DemoSeedCounts,
  DemoSeedRepository,
  DemoSeedSummary,
} from "../apps/server/src/demo/types.js";

/**
 * Demo fixture, seeder idempotency, CLI/script contracts, and module-boundary
 * checks for issue #109.
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MUTATION_WORDING =
  /\b(approve|approved|approval|publish|published|rollback|rolled_back|rotate|rotated|disconnect|disconnected)\b/i;

const rootPkg = JSON.parse(read("package.json")) as {
  scripts?: Record<string, string>;
};
const serverPkg = JSON.parse(read("apps/server/package.json")) as {
  scripts?: Record<string, string>;
};

class MemoryDemoSeedRepository implements DemoSeedRepository {
  readonly tenants = new Map<string, DemoFixture["tenant"]>();
  readonly instances = new Map<string, DemoFixture["instance"]>();
  readonly failures = new Map<string, DemoFixture["failures"][number]>();
  readonly diagnoses = new Map<string, DemoFixture["failures"][number]["diagnosis"]>();
  readonly patches = new Map<
    string,
    NonNullable<DemoFixture["failures"][number]["patch"]>
  >();
  readonly replays = new Map<
    string,
    NonNullable<DemoFixture["failures"][number]["replay"]>
  >();

  async seed(fixture: DemoFixture): Promise<DemoSeedSummary> {
    this.tenants.set(fixture.tenant.id, fixture.tenant);
    this.instances.set(fixture.instance.id, fixture.instance);
    for (const failure of fixture.failures) {
      this.failures.set(failure.id, failure);
      this.diagnoses.set(failure.diagnosis.id, failure.diagnosis);
      if (failure.patch !== null) this.patches.set(failure.patch.id, failure.patch);
      if (failure.replay !== null) {
        this.replays.set(failure.replay.id, failure.replay);
      }
    }
    const counts: DemoSeedCounts = {
      tenants: this.tenants.size,
      instances: this.instances.size,
      failures: this.failures.size,
      diagnoses: this.diagnoses.size,
      patches: this.patches.size,
      replays: this.replays.size,
    };
    return {
      ok: true,
      tenantId: fixture.tenant.id,
      tenantSlug: fixture.tenant.slug,
      counts,
    };
  }
}

describe("demo fixture", () => {
  it("defines one fixed demo tenant, instance, two paired failures, and one unpaired credentials-refused failure", () => {
    const fixture = buildDemoFixture();
    expect(fixture.tenant).toMatchObject({
      id: DEMO_TENANT_ID,
      slug: DEMO_TENANT_SLUG,
      name: DEMO_TENANT_NAME,
    });
    expect(fixture.instance.id).toBe(DEMO_INSTANCE_ID);
    expect(fixture.failures.map((failure) => failure.status)).toEqual([
      "verified",
      "patched",
      "diagnosed",
    ]);
    expect(fixture.failures.map((failure) => failure.id)).toEqual([
      DEMO_FAILURE_VERIFIED_ID,
      DEMO_FAILURE_PATCHED_ID,
      DEMO_FAILURE_DIAGNOSED_ID,
    ]);
    expect(fixture.failures.map((failure) => failure.diagnosis.id)).toEqual([
      DEMO_DIAGNOSIS_VERIFIED_ID,
      DEMO_DIAGNOSIS_PATCHED_ID,
      DEMO_DIAGNOSIS_DIAGNOSED_ID,
    ]);
    expect(fixture.failures.map((failure) => failure.patch?.id ?? null)).toEqual([
      DEMO_PATCH_VERIFIED_ID,
      DEMO_PATCH_PATCHED_ID,
      null,
    ]);
    expect(fixture.failures.map((failure) => failure.replay?.id ?? null)).toEqual([
      DEMO_REPLAY_VERIFIED_ID,
      DEMO_REPLAY_PATCHED_ID,
      null,
    ]);

    const ids = [
      fixture.tenant.id,
      fixture.instance.id,
      ...fixture.failures.flatMap((failure) => [
        failure.id,
        failure.diagnosis.id,
        ...(failure.patch === null ? [] : [failure.patch.id]),
        ...(failure.replay === null ? [] : [failure.replay.id]),
      ]),
    ];
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id, id).toMatch(UUID_PATTERN);

    for (const failure of fixture.failures) {
      expect(failure.instanceId).toBe(DEMO_INSTANCE_ID);
      expect(failure.timeline.length).toBeGreaterThan(0);
      expect(failure.diagnosis.evidence.length).toBeGreaterThan(0);
      expect(failure.diagnosis.ruleHits.length).toBeGreaterThan(0);
      expect(Number.isFinite(Date.parse(failure.createdAt))).toBe(true);
      expect(Number.isFinite(Date.parse(failure.diagnosis.createdAt))).toBe(true);
      if (failure.patch !== null) {
        expect(failure.patch.patch.ops).toBeInstanceOf(Array);
        expect(Number.isFinite(Date.parse(failure.patch.createdAt))).toBe(true);
      }
      if (failure.replay !== null) {
        expect(failure.replay.assertions).toHaveLength(5);
        expect(failure.replay.assertions.map((item) => item.type)).toEqual([
          "failing_node_succeeds",
          "zero_live_outbound_calls",
          "expected_downstream_call_counts",
          "output_shape",
          "timeout",
        ]);
        expect(Number.isFinite(Date.parse(failure.replay.createdAt))).toBe(true);
      }
    }

    const paired = fixture.failures.filter(
      (failure) => failure.patch !== null && failure.replay !== null,
    );
    const unpaired = fixture.failures.filter(
      (failure) => failure.patch === null && failure.replay === null,
    );
    expect(paired).toHaveLength(2);
    expect(unpaired).toHaveLength(1);
    expect(unpaired[0]?.id).toBe(DEMO_FAILURE_DIAGNOSED_ID);

    const refused = fixture.failures[2];
    expect(refused).toMatchObject({
      status: "diagnosed",
      patch: null,
      replay: null,
      patchRefusalReason: "credentials",
    });
    expect(refused?.diagnosis.failureClass).toBe("credential_or_permission");
  });

  it("is deterministic across calls and avoids mutation terminology", () => {
    const first = buildDemoFixture();
    const second = buildDemoFixture();
    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(JSON.stringify(first)).not.toMatch(MUTATION_WORDING);
    expect(first.failures[0]?.replay?.outcome).toBe("passed");
    expect(first.failures[1]?.replay?.outcome).toBe("passed");
    expect(first.failures[2]?.replay).toBeNull();
    expect(first.failures[2]?.patch).toBeNull();
  });
});

describe("demo seeder idempotency", () => {
  it("keeps counts and stable row ids unchanged across two runs", async () => {
    const repository = new MemoryDemoSeedRepository();
    const seeder = createDemoSeeder({ repository });
    const first = await seeder.run();
    const firstIds = {
      tenants: [...repository.tenants.keys()],
      instances: [...repository.instances.keys()],
      failures: [...repository.failures.keys()],
      diagnoses: [...repository.diagnoses.keys()],
      patches: [...repository.patches.keys()],
      replays: [...repository.replays.keys()],
    };

    const second = await seeder.run();

    expect(first).toEqual(second);
    expect(first).toEqual({
      ok: true,
      tenantId: DEMO_TENANT_ID,
      tenantSlug: "demo",
      counts: {
        tenants: 1,
        instances: 1,
        failures: 3,
        diagnoses: 3,
        patches: 2,
        replays: 2,
      },
    });
    expect({
      tenants: [...repository.tenants.keys()],
      instances: [...repository.instances.keys()],
      failures: [...repository.failures.keys()],
      diagnoses: [...repository.diagnoses.keys()],
      patches: [...repository.patches.keys()],
      replays: [...repository.replays.keys()],
    }).toEqual(firstIds);
    expect(repository.tenants.size).toBe(1);
    expect(repository.failures.size).toBe(3);
    expect(repository.patches.size).toBe(2);
    expect(repository.replays.size).toBe(2);
  });
});

describe("demo public path helper", () => {
  it("matches only the public overview and single-segment detail routes", () => {
    expect(isPublicDemoPath("/api/demo")).toBe(true);
    expect(isPublicDemoPath(`/api/demo/failures/${DEMO_FAILURE_VERIFIED_ID}`)).toBe(
      true,
    );
    for (const path of [
      "/api",
      "/api/demo/",
      "/api/demo/failures",
      "/api/demo/failures/",
      "/api/demo/failures/a/b",
      "/api/demo/extra",
      "/api/failures",
    ]) {
      expect(isPublicDemoPath(path), path).toBe(false);
    }
  });
});

describe("demo scripts, docs, and module boundaries", () => {
  it("exposes demo:seed and seed:demo scripts from root and server packages", () => {
    expect(rootPkg.scripts?.["demo:seed"]).toContain(
      "apps/server/dist/demo/seed-cli.js",
    );
    expect(rootPkg.scripts?.["seed:demo"]).toContain(
      "apps/server/dist/demo/seed-cli.js",
    );
    expect(serverPkg.scripts?.["demo:seed"]).toContain(
      "dist/demo/seed-cli.js",
    );
    expect(serverPkg.scripts?.["seed:demo"]).toContain(
      "dist/demo/seed-cli.js",
    );
  });

  it("ships a CLI entrypoint with JSON output and non-zero failure exit", () => {
    const cli = read("apps/server/src/demo/seed-cli.ts");
    expect(cli).toContain("isMainModule");
    expect(cli).toContain("JSON.stringify(summary)");
    expect(cli).toContain("process.exitCode = 1");
    expect(cli).toContain("createDemoSeeder");
    expect(cli).toContain("createDemoRepository");
    expect(cli).toContain("console.error");
    expect(cli).not.toMatch(/\.(get|post|put|patch|delete)\s*\(/);
  });

  it("keeps the demo barrel free of CLI and database imports", () => {
    const barrel = read("apps/server/src/demo/index.ts");
    expect(barrel).toContain("./ids.js");
    expect(barrel).toContain("./fixture.js");
    expect(barrel).toContain("./seeder.js");
    expect(barrel).toContain("./service.js");
    expect(barrel).not.toContain("seed-cli");
    expect(barrel).not.toContain("demo-repository");
    expect(barrel).not.toMatch(/from ["'](pg|hono|next|react)/);
  });

  it("keeps the pure demo domain modules free of SQL, HTTP, and framework imports", () => {
    for (const file of [
      "apps/server/src/demo/ids.ts",
      "apps/server/src/demo/types.ts",
      "apps/server/src/demo/fixture.ts",
      "apps/server/src/demo/fixtures/verified-failure.ts",
      "apps/server/src/demo/fixtures/patched-failure.ts",
      "apps/server/src/demo/fixtures/diagnosed-failure.ts",
      "apps/server/src/demo/fixtures/replay-assertion.ts",
      "apps/server/src/demo/seeder.ts",
      "apps/server/src/demo/service.ts",
      "apps/server/src/demo/index.ts",
    ]) {
      const source = read(file);
      expect(source, file).not.toMatch(/from ["'](pg|hono|next|react|@base-ui)/);
      expect(source, file).not.toMatch(/\b(INSERT INTO|UPDATE |DELETE FROM|SELECT .* FROM)\b/);
    }
    const repository = read("apps/server/src/db/demo-repository.ts");
    expect(repository).toContain("tenantScope");
    expect(repository).toContain("ON CONFLICT (id) DO UPDATE");
    expect(repository).toContain("INSERT INTO tenants");
    const demoDirFiles = [
      "apps/server/src/demo/ids.ts",
      "apps/server/src/demo/types.ts",
      "apps/server/src/demo/fixture.ts",
      "apps/server/src/demo/fixtures/verified-failure.ts",
      "apps/server/src/demo/fixtures/patched-failure.ts",
      "apps/server/src/demo/fixtures/diagnosed-failure.ts",
      "apps/server/src/demo/fixtures/replay-assertion.ts",
      "apps/server/src/demo/seeder.ts",
      "apps/server/src/demo/service.ts",
      "apps/server/src/demo/index.ts",
    ];
    for (const file of demoDirFiles) {
      expect(read(file), file).not.toContain("INSERT INTO");
      expect(read(file), file).not.toMatch(/client\.query\(/);
    }
    for (const path of [
      "apps/server/src/demo/seed-cli.ts",
      "apps/server/src/db/demo-repository.ts",
      "apps/server/src/api/demo.ts",
      "apps/server/src/api/demo-view.ts",
    ]) {
      expect(existsSync(path), path).toBe(true);
    }
  });

  it("documents the seeder, public demo page, and ledger entry", () => {
    const agents = read("AGENTS.md");
    expect(agents).toContain("apps/server/src/demo/");
    expect(agents).toContain("apps/web/features/demo/");
    expect(agents).toContain("demo:seed");
    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("issue #109");
    expect(ledger).toContain("/demo");
    const readme = read("README.md");
    expect(readme).toContain("demo:seed");
    expect(readme).toContain("seed:demo");
    expect(readme).toContain("/demo");
    expect(readme).toContain("/api/demo");
    expect(readme).toContain("Demo data");
  });

  it("documents standalone start:api demo seeding in AGENTS.md (issue #386)", () => {
    const lines = read("AGENTS.md").split("\n");
    const mainRow = lines.find((line) =>
      line.startsWith("| `apps/server/src/main.ts` |"),
    );
    expect(mainRow).toBeDefined();
    expect(mainRow).toContain("public demo workspace");
    expect(mainRow).toContain("parseSeedDemoSetting");
    expect(mainRow).toContain("seedDemoWorkspace");
    expect(mainRow).toContain("KINTSUGI_SEED_DEMO");
    expect(mainRow).toContain("/healthz");
    expect(mainRow).toContain("No route definitions");

    const startApiLine = lines
      .map((line) => line.trim())
      .find((line) => line.startsWith("npm run start:api"));
    expect(startApiLine).toBeDefined();
    expect(startApiLine).toContain("demo");
    expect(startApiLine).toContain("KINTSUGI_SEED_DEMO");
    expect(startApiLine).toContain('GET /healthz -> {"ok":true}');

    const mainSource = read("apps/server/src/main.ts");
    expect(mainSource).toContain("parseSeedDemoSetting");
    expect(mainSource).toContain("seedDemoWorkspace");
  });
});
