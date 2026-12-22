import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Static contract tests (issues #22 and #116): prove the container deployment
 * files pin the required shape with zero docker dependency — plain text reads
 * plus a tiny indentation-based service splitter, so the tests run in CI
 * exactly as they do on an operator box.
 */

const composeText = readFileSync("docker-compose.yml", "utf8");
const rootDockerfile = readFileSync("Dockerfile", "utf8");
const serverDockerfile = readFileSync("apps/server/Dockerfile", "utf8");
const webDockerfile = readFileSync("apps/web/Dockerfile", "utf8");
const packageJson = JSON.parse(readFileSync("package.json", "utf8")) as {
  bin?: Record<string, string>;
  engines?: Record<string, string>;
};
const serverPackageJson = JSON.parse(
  readFileSync("apps/server/package.json", "utf8"),
) as { dependencies?: Record<string, string> };
const webPackageJson = JSON.parse(
  readFileSync("apps/web/package.json", "utf8"),
) as { dependencies?: Record<string, string> };

/**
 * Split the top-level `services:` mapping into per-service blocks. Service
 * headers are exactly two-space indented (`  api:`); a block runs until the
 * next service header or the next column-zero line.
 */
function serviceBlocks(text: string): Map<string, string> {
  const blocks = new Map<string, string>();
  const lines = text.split("\n");
  let current: string | null = null;
  let start = 0;
  const flush = (end: number): void => {
    if (current !== null) blocks.set(current, lines.slice(start, end).join("\n"));
    current = null;
  };
  let inServices = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    if (/^\S/.test(line)) inServices = /^services:\s*$/.test(line);
    if (!inServices) continue;
    const header = /^  (\S+):\s*$/.exec(line);
    if (header !== null) {
      flush(i);
      current = header[1] as string;
      start = i;
    } else if (/^\S/.test(line)) {
      flush(i);
    }
  }
  flush(lines.length);
  return blocks;
}

const services = serviceBlocks(composeText);

function service(name: string): string {
  const block = services.get(name);
  if (block === undefined) throw new Error(`test: service "${name}" missing from docker-compose.yml`);
  return block;
}

describe("docker-compose core stack", () => {
  it("defines db, migrate, api, worker, and web services", () => {
    for (const name of ["db", "migrate", "api", "worker", "web"]) {
      expect(services.has(name), `service "${name}" defined`).toBe(true);
    }
  });

  it("keeps core services ungated by profiles so default compose up starts them", () => {
    for (const name of ["db", "migrate", "api", "worker", "web"]) {
      expect(service(name), `${name} must not require a profile`).not.toMatch(/^\s+profiles:/m);
    }
  });

  it("defines dev and ops profiles for optional services", () => {
    for (const name of ["mock-upstream", "n8n"]) {
      expect(service(name)).toContain('profiles: ["dev"]');
    }
    expect(service("uptime")).toContain('profiles: ["ops"]');
  });

  it("db is Postgres 16 with the shared volume, loopback port, and required password", () => {
    const db = service("db");
    expect(db).toContain("image: postgres:16");
    expect(db).toContain("kintsugi-pgdata");
    expect(db).toContain("127.0.0.1:${POSTGRES_PORT:-5432}:5432");
    expect(db).toContain("${POSTGRES_PASSWORD:?");
    expect(db).not.toContain("${POSTGRES_PASSWORD:-");
    expect(db).toContain("pg_isready");
  });

  it("migrate runs the built migration CLI after db is healthy and does not restart", () => {
    const migrate = service("migrate");
    expect(migrate).toContain("apps/server/dist/db/migrate-cli.js");
    expect(migrate).toContain("dockerfile: apps/server/Dockerfile");
    expect(migrate).toContain("target: api");
    expect(migrate).toContain("condition: service_healthy");
    expect(migrate).toContain('restart: "no"');
    expect(migrate).toContain("POSTGRES_HOST: db");
    expect(migrate).toContain('DATABASE_URL: ""');
  });

  it("api and worker wait for migrations and mount the host artifact directory", () => {
    for (const name of ["api", "worker"]) {
      const block = service(name);
      expect(block).toContain("condition: service_completed_successfully");
      expect(block).toContain("dockerfile: apps/server/Dockerfile");
      expect(block).toContain("target: " + name);
      expect(block).toContain("./data/artifacts:/data/artifacts");
      expect(block).toContain("KINTSUGI_ARTIFACTS_DIR: /data/artifacts");
      expect(block).toContain("POSTGRES_HOST: db");
    }
  });

  it("api publishes loopback port 8080 and healthchecks /healthz", () => {
    const api = service("api");
    expect(api).toContain("127.0.0.1:${PORT:-8080}:8080");
    expect(api).toContain("/healthz");
    expect(api).toContain("service_completed_successfully");
  });

  it("web builds the web Dockerfile, publishes loopback 3000, healthchecks /, and proxies /api to the API", () => {
    const web = service("web");
    expect(web).toContain("dockerfile: apps/web/Dockerfile");
    expect(web).toContain("127.0.0.1:${WEB_PORT:-3000}:3000");
    expect(web).toContain("http://127.0.0.1:3000/");
    expect(web).toContain("KINTSUGI_API_URL: http://api:8080");
    expect(web).toMatch(/depends_on:\s*\n\s+api:\s*\n\s+condition: service_healthy/);
  });

  it("ops uptime sidecar targets the API health endpoint and mounts scripts read-only", () => {
    const uptime = service("uptime");
    expect(uptime).toContain("./scripts:/scripts:ro");
    expect(uptime).toContain("KINTSUGI_HEALTH_URL: http://api:8080/healthz");
    expect(uptime).toContain("uptime-check.mjs");
    expect(uptime).toContain("--loop");
  });

  it("drops the legacy external gateway network and never embeds credentials", () => {
    expect(composeText).not.toContain("web_gateway");
    expect(composeText).not.toContain("external: true");
    expect(composeText).not.toMatch(/KINTSUGI_ENCRYPTION_KEY\s*[:=]\s*["']?[A-Fa-f0-9]{16,}/);
    expect(composeText).not.toMatch(/API_KEY\s*[:=]\s*["']?[A-Za-z0-9_-]{16,}/);
  });
});

function nodeTags(text: string): string[] {
  return [...text.matchAll(/^FROM node:(\S+)/gm)].map((match) => match[1] as string);
}

function nodeVersion(tag: string): [number, number, number] {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(tag);
  if (match === null) throw new Error(`test: node tag "${tag}" lacks an exact version`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function atOrAbove(tag: string, minimum: [number, number, number]): boolean {
  const version = nodeVersion(tag);
  for (let i = 0; i < 3; i++) {
    if (version[i] !== minimum[i]) return (version[i] as number) > (minimum[i] as number);
  }
  return true;
}

describe("server and web Dockerfiles", () => {
  it("pin exact patched node 22 tags at or above 22.23.4 in each image", () => {
    for (const [name, text] of [
      ["apps/server/Dockerfile", serverDockerfile],
      ["apps/web/Dockerfile", webDockerfile],
      ["Dockerfile", rootDockerfile],
    ] as const) {
      const tags = nodeTags(text);
      expect(tags, name).toHaveLength(2);
      expect(tags[0], name).toMatch(/^22\.\d+\.\d+$/);
      expect(tags[1], name).toMatch(/^22\.\d+\.\d+-slim$/);
      for (const tag of tags) expect(atOrAbove(tag, [22, 23, 4]), `${name} ${tag}`).toBe(true);
      expect(text, name).not.toMatch(/^FROM node:22(?:\s|$)/m);
      expect(text, name).not.toMatch(/node:(2[3-9]|[3-9]\d)/);
    }
  });

  it("server image exposes api and worker targets with distinct commands", () => {
    expect(serverDockerfile).toContain("FROM runtime AS api");
    expect(serverDockerfile).toContain("FROM runtime AS worker");
    expect(serverDockerfile).toContain('CMD ["node", "apps/server/dist/main.js"]');
    expect(serverDockerfile).toContain('CMD ["node", "apps/server/dist/worker/main.js"]');
    expect(serverDockerfile).toContain("COPY apps/server/migrations apps/server/migrations");
    expect(serverDockerfile).toContain("USER node");
    expect(serverDockerfile).toContain("npm ci --omit=dev --workspace @kintsugi/server");
    expect(serverPackageJson.dependencies?.["@earendil-works/pi-ai"]).toBeDefined();
  });

  it("web image builds the export and serves it with serve-export.mjs as non-root", () => {
    expect(webPackageJson.dependencies?.["@kintsugi/shared"]).toBe("0.1.0");
    const sharedBuildIndex = webDockerfile.indexOf("npm run build -w @kintsugi/shared");
    const webBuildIndex = webDockerfile.indexOf("npm run build -w @kintsugi/web");
    expect(sharedBuildIndex).toBeGreaterThan(-1);
    expect(webBuildIndex).toBeGreaterThan(sharedBuildIndex);
    expect(webDockerfile).toContain("npm run build -w @kintsugi/web");
    expect(webDockerfile).toContain("apps/web/out");
    expect(webDockerfile).toContain("apps/web/scripts");
    expect(webDockerfile).toContain("packages/shared/src");
    expect(webDockerfile).toContain("USER node");
    expect(webDockerfile).toContain('CMD ["node", "apps/web/scripts/serve-export.mjs"]');
    expect(webDockerfile).toContain("EXPOSE 3000");
  });

  it("never copies .env or secrets into images", () => {
    for (const text of [serverDockerfile, webDockerfile, rootDockerfile]) {
      expect(text).not.toMatch(/COPY\s+\.env\b/);
      expect(text).not.toMatch(/KINTSUGI_ENCRYPTION_KEY\s*=/);
    }
  });
});

describe("root v1 Dockerfile", () => {
  it("defaults to serving the API via the kintsugi bin and keeps mock-upstream", () => {
    expect(rootDockerfile).toContain('CMD ["kintsugi", "api"]');
    expect(rootDockerfile).toContain("mock-upstream");
  });
});

describe("package.json", () => {
  it("exposes kintsugi and mock-upstream bins", () => {
    expect(packageJson.bin?.["kintsugi"]).toBe("bin/kintsugi");
    const bins = Object.values(packageJson.bin ?? {});
    expect(bins.some((target) => target.includes("mockupstream"))).toBe(true);
  });

  it("engines stays on node 22 (nothing above 22)", () => {
    expect(packageJson.engines?.["node"]).toBeDefined();
    expect(packageJson.engines?.["node"] as string).not.toMatch(/2[3-9]|[3-9]\d/);
  });
});
