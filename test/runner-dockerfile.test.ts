import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Static contract test (issue #222): the runner image builds from the runner/
 * context, so every context COPY source in runner/Dockerfile must be relative
 * to runner/ and exist in the checkout. Plain text reads keep CI free of a
 * Docker daemon.
 */

const dockerfileText = readFileSync("runner/Dockerfile", "utf8");
const dockerignoreText = readFileSync("runner/.dockerignore", "utf8");
const readmeText = readFileSync("README.md", "utf8");

/** Join backslash-continued lines and drop comment/blank lines. */
function logicalLines(text: string): string[] {
  const result: string[] = [];
  let current = "";
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (current === "" && (line === "" || line.startsWith("#"))) continue;
    if (line.endsWith("\\")) {
      current += `${line.slice(0, -1).trim()} `;
    } else {
      current += line;
      result.push(current.trim());
      current = "";
    }
  }
  if (current.trim() !== "") result.push(current.trim());
  return result;
}

interface CopyInstruction {
  sources: string[];
  destination: string;
}

function contextCopies(text: string): CopyInstruction[] {
  const copies: CopyInstruction[] = [];
  for (const line of logicalLines(text)) {
    if (!/^COPY\s+/i.test(line)) continue;
    let tokens = line.split(/\s+/).slice(1);
    if (tokens.some((token) => /^--from=/i.test(token))) continue;
    tokens = tokens.filter((token) => !token.startsWith("--"));
    const destination = tokens.pop();
    if (destination === undefined || tokens.length === 0) {
      throw new Error(`test: malformed COPY instruction "${line}"`);
    }
    copies.push({ sources: tokens, destination });
  }
  return copies;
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

const copies = contextCopies(dockerfileText);

describe("runner/Dockerfile build context", () => {
  it("exists and has context COPY instructions", () => {
    expect(dockerfileText.trim().length).toBeGreaterThan(0);
    expect(copies.length).toBeGreaterThan(0);
  });

  it("uses only runner-relative COPY sources that exist in the runner/ context", () => {
    for (const { sources } of copies) {
      for (const source of sources) {
        expect(source.startsWith("runner/"), `COPY source "${source}" must not carry a runner/ prefix`).toBe(false);
        expect(source.startsWith("/"), `COPY source "${source}" must not be absolute`).toBe(false);
        expect(source.split("/").includes(".."), `COPY source "${source}" must not escape the context`).toBe(false);
        expect(existsSync(join("runner", source)), `COPY source "${source}" missing under runner/`).toBe(true);
      }
    }
  });

  it("copies package.json and src from the runner context", () => {
    const allSources = copies.flatMap((copy) => copy.sources);
    expect(allSources).toContain("package.json");
    expect(allSources).toContain("src");
  });

  it("pins exact patched node 22 tags: builder and slim runtime", () => {
    const nodeTags = [...dockerfileText.matchAll(/^FROM node:(\S+)/gm)].map((match) => match[1] as string);
    expect(nodeTags).toHaveLength(2);
    expect(nodeTags[0]).toMatch(/^22\.\d+\.\d+$/);
    expect(nodeTags[1]).toMatch(/^22\.\d+\.\d+-slim$/);
    for (const tag of nodeTags) expect(atOrAbove(tag, [22, 23, 4]), `node tag ${tag}`).toBe(true);
    expect(dockerfileText).not.toMatch(/node:(2[3-9]|[3-9]\d)/);
  });

  it("runs the runtime stage as non-root and starts the runner entrypoint", () => {
    expect(dockerfileText).toContain("USER node");
    expect(dockerfileText).toContain('ENTRYPOINT ["node", "/app/dist/main.js"]');
  });
});

describe("runner/.dockerignore", () => {
  const ignored = dockerignoreText
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));

  it("excludes build junk from the runner context", () => {
    expect(ignored).toContain("node_modules/");
    expect(ignored).toContain("dist/");
  });

  it("does not exclude copied runner sources or manifests", () => {
    for (const needed of ["package.json", "tsconfig.json", "src"]) {
      expect(ignored).not.toContain(needed);
      expect(ignored).not.toContain(`${needed}/`);
      expect(ignored).not.toContain(`!${needed}`);
    }
  });
});

describe("README runner build instructions", () => {
  const dockerSection = readmeText.split(/^##\s+Docker\s*$/m)[1]?.split(/^##\s+/m)[0] ?? "";
  const backticked = [...dockerSection.matchAll(/`([^`]+)`/g)].map((match) => match[1] as string);
  const runnerBuilds = backticked.filter((command) => /^docker build\b/.test(command) && command.includes("runner/"));
  const rootRunnerBuilds = backticked.filter(
    (command) => /^docker build\b/.test(command) && command.includes("runner/Dockerfile") && /(?:^|\s)\.\s*$/.test(command),
  );

  it("documents building the runner image from the runner/ context", () => {
    expect(runnerBuilds.some((command) => /^docker build -t kintsugi-runner:latest runner\/$/.test(command))).toBe(true);
  });

  it("never documents a root-context build for the runner Dockerfile", () => {
    expect(rootRunnerBuilds).toEqual([]);
  });
});
