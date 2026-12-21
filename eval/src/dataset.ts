/**
 * Versioned golden dataset loader: discovers the newest version directory
 * under `eval/dataset`, parses/validates its manifest, and loads every sorted
 * `cases/*.json` fixture with descriptive validation errors.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  DatasetManifest,
  GoldenCase,
  GoldenCaseExpected,
  GoldenCaseFixture,
  LoadedDataset,
} from "./types.js";

type UnknownRecord = Record<string, unknown>;

const REPLAY_OUTCOMES = new Set(["passed", "failed", "error"]);

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function naturalCompare(left: string, right: string): number {
  const leftParts = left.match(/\d+|\D+/g) ?? [left];
  const rightParts = right.match(/\d+|\D+/g) ?? [right];
  const length = Math.max(leftParts.length, rightParts.length);
  for (let index = 0; index < length; index += 1) {
    const a = leftParts[index] ?? "";
    const b = rightParts[index] ?? "";
    if (a === b) continue;
    const aNumeric = /^\d+$/.test(a);
    const bNumeric = /^\d+$/.test(b);
    if (aNumeric && bNumeric) {
      const diff = Number(a) - Number(b);
      if (diff !== 0) return diff;
      continue;
    }
    return a < b ? -1 : 1;
  }
  return 0;
}

function readJsonFile(path: string): unknown {
  const text = readFileSync(path, "utf8");
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`invalid JSON in ${path}: ${message}`);
  }
}

function validateManifest(raw: unknown, path: string): DatasetManifest {
  if (!isRecord(raw)) throw new Error(`manifest ${path} must be a JSON object`);
  const version = nonEmptyString(raw.version);
  if (version === null) throw new Error(`manifest ${path}: version must be a non-empty string`);
  if (
    typeof raw.threshold !== "number" ||
    !Number.isFinite(raw.threshold) ||
    raw.threshold <= 0 ||
    raw.threshold > 1
  ) {
    throw new Error(`manifest ${path}: threshold must be a finite number in (0, 1]`);
  }
  const manifest: DatasetManifest = { version, threshold: raw.threshold };
  if (typeof raw.description === "string" && raw.description.trim() !== "") {
    manifest.description = raw.description;
  }
  return manifest;
}

function validateExpected(raw: unknown, path: string): GoldenCaseExpected {
  if (!isRecord(raw)) throw new Error(`${path}: expected must be an object`);
  const failureClass = nonEmptyString(raw.failure_class);
  if (failureClass === null) {
    throw new Error(`${path}: expected.failure_class must be a non-empty string`);
  }
  if (typeof raw.patch_valid !== "boolean") {
    throw new Error(`${path}: expected.patch_valid must be a boolean`);
  }
  if (
    !Array.isArray(raw.allowed_patch_ops) ||
    raw.allowed_patch_ops.some((entry) => typeof entry !== "string")
  ) {
    throw new Error(`${path}: expected.allowed_patch_ops must be a string array`);
  }
  if (typeof raw.replay_outcome !== "string" || !REPLAY_OUTCOMES.has(raw.replay_outcome)) {
    throw new Error(`${path}: expected.replay_outcome must be passed, failed, or error`);
  }
  if (typeof raw.assertions_passed !== "boolean") {
    throw new Error(`${path}: expected.assertions_passed must be a boolean`);
  }
  return {
    failure_class: failureClass,
    patch_valid: raw.patch_valid,
    allowed_patch_ops: [...raw.allowed_patch_ops],
    replay_outcome: raw.replay_outcome as GoldenCaseExpected["replay_outcome"],
    assertions_passed: raw.assertions_passed,
  };
}

function validateFixture(raw: unknown, path: string): GoldenCaseFixture {
  if (!isRecord(raw)) throw new Error(`${path}: fixture must be an object`);
  if (!isRecord(raw.workflow)) {
    throw new Error(`${path}: fixture.workflow must be an object`);
  }
  return raw as GoldenCaseFixture;
}

function validateCase(raw: unknown, path: string, seenIds: Set<string>): GoldenCase {
  if (!isRecord(raw)) throw new Error(`${path}: case must be a JSON object`);
  const id = nonEmptyString(raw.id);
  if (id === null) throw new Error(`${path}: id must be a non-empty string`);
  if (seenIds.has(id)) throw new Error(`${path}: duplicate case id "${id}"`);
  seenIds.add(id);
  const fixture = validateFixture(raw.fixture, path);
  const expected = validateExpected(raw.expected, path);
  if (!Array.isArray(raw.replay_assertions) || raw.replay_assertions.length === 0) {
    throw new Error(`${path}: replay_assertions must be a non-empty array`);
  }
  const caseDef: GoldenCase = {
    id,
    fixture,
    expected,
    replay_assertions: raw.replay_assertions,
  };
  const version = nonEmptyString(raw.version);
  if (version !== null) caseDef.version = version;
  const title = nonEmptyString(raw.title);
  if (title !== null) caseDef.title = title;
  if (isRecord(raw.llm)) {
    caseDef.llm = {
      ...(typeof raw.llm.scenario === "string" ? { scenario: raw.llm.scenario } : {}),
    };
  }
  return caseDef;
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function resolveVersionDir(root: string): string {
  const rootManifest = join(root, "manifest.json");
  if (isDirectory(root) && safeExists(rootManifest)) return root;
  if (!isDirectory(root)) throw new Error(`dataset root not found: ${root}`);
  const versionDirs = readdirSync(root)
    .filter((entry) => isDirectory(join(root, entry)))
    .filter((entry) => safeExists(join(root, entry, "manifest.json")))
    .sort(naturalCompare);
  const newest = versionDirs[versionDirs.length - 1];
  if (newest === undefined) {
    throw new Error(`no version directory with manifest.json found under ${root}`);
  }
  return join(root, newest);
}

function safeExists(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}

export function defaultDatasetRoot(): string {
  return fileURLToPath(new URL("../dataset", import.meta.url));
}

/** Loads the newest dataset version under `datasetRoot` and validates it. */
export function loadDataset(datasetRoot?: string): LoadedDataset {
  const root = resolve(datasetRoot ?? defaultDatasetRoot());
  const versionDir = resolveVersionDir(root);
  const manifestPath = join(versionDir, "manifest.json");
  const manifest = validateManifest(readJsonFile(manifestPath), manifestPath);
  const casesDir = join(versionDir, "cases");
  if (!isDirectory(casesDir)) {
    throw new Error(`dataset cases directory not found: ${casesDir}`);
  }
  const files = readdirSync(casesDir)
    .filter((entry) => entry.endsWith(".json"))
    .sort();
  if (files.length === 0) {
    throw new Error(`dataset has no cases under ${casesDir}`);
  }
  const seenIds = new Set<string>();
  const cases = files.map((file) => {
    const path = join(casesDir, file);
    return validateCase(readJsonFile(path), path, seenIds);
  });
  return { root, versionDir, manifest, cases };
}
