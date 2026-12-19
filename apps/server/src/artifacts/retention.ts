/**
 * Artifact retention (issue #88): scans tenant-prefixed artifacts, deletes
 * those whose mtime is older than the configured cutoff, and returns counts.
 * Framework-free so it can run from a CLI, a job handler, or tests.
 */
import {
  parseRetentionDays,
  resolveRetentionDays,
  type ArtifactEnv,
} from "./config.js";
import { ArtifactStore, type ArtifactStoreOptions, type StoredArtifact } from "./store.js";

export interface RetentionResult {
  scanned: number;
  deleted: number;
  kept: number;
  cutoff: string;
  retentionDays: number;
}

export interface RetentionStore {
  root?: string;
  retentionDays?: number;
  list(tenantId?: string): StoredArtifact[];
  delete(tenantIdOrKey: string, id?: string): boolean;
}

export interface RetentionOptions {
  store?: RetentionStore;
  artifactStore?: RetentionStore;
  artifact_store?: RetentionStore;
  root?: string;
  dir?: string;
  baseDir?: string;
  artifactsDir?: string;
  artifacts_dir?: string;
  env?: ArtifactEnv;
  retentionDays?: number | string;
  days?: number | string;
  now?: Date | string | number | (() => Date);
}

export type RetentionHandlerInput =
  | RetentionOptions
  | Array<{ data?: RetentionOptions }>
  | { data?: RetentionOptions }
  | number
  | undefined;

const MILLISECONDS_PER_DAY = 86_400_000;

const OPTION_KEYS = [
  "store",
  "artifactStore",
  "artifact_store",
  "root",
  "dir",
  "baseDir",
  "artifactsDir",
  "artifacts_dir",
  "env",
  "retentionDays",
  "days",
  "now",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRetentionStore(value: unknown): value is RetentionStore {
  return (
    isRecord(value) &&
    typeof value.list === "function" &&
    typeof value.delete === "function"
  );
}

function looksLikeEnv(value: Record<string, unknown>): boolean {
  if (OPTION_KEYS.some((key) => key in value)) return false;
  return Object.keys(value).some(
    (key) =>
      key.startsWith("KINTSUGI_") ||
      key.startsWith("ARTIFACT") ||
      key === "RETENTION_DAYS" ||
      key === "env",
  );
}

function resolveNow(value: RetentionOptions["now"], fallback: Date): Date {
  if (value === undefined) return fallback;
  const candidate = typeof value === "function" ? value() : value;
  const date =
    candidate instanceof Date
      ? candidate
      : typeof candidate === "number" || typeof candidate === "string"
        ? new Date(candidate)
        : null;
  if (date === null || Number.isNaN(date.getTime())) {
    throw new Error("invalid retention clock");
  }
  return date;
}

function firstTrimmedString(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return undefined;
}

function mergeOptions(
  base: RetentionOptions,
  override: RetentionOptions,
): RetentionOptions {
  const merged: RetentionOptions = { ...base };
  if (override.days !== undefined || override.retentionDays !== undefined) {
    delete merged.days;
    delete merged.retentionDays;
  }
  if (
    override.artifactsDir !== undefined ||
    override.artifacts_dir !== undefined ||
    override.root !== undefined ||
    override.dir !== undefined ||
    override.baseDir !== undefined
  ) {
    delete merged.artifactsDir;
    delete merged.artifacts_dir;
    delete merged.root;
    delete merged.dir;
    delete merged.baseDir;
  }
  if (override.store !== undefined || override.artifactStore !== undefined || override.artifact_store !== undefined) {
    delete merged.store;
    delete merged.artifactStore;
    delete merged.artifact_store;
  }
  return { ...merged, ...override };
}

function resolveRetentionInput(
  storeOrOptions: RetentionStore | RetentionOptions | ArtifactEnv | undefined,
  maybeOptions: RetentionOptions | number | undefined,
): {
  store: RetentionStore;
  days: number;
  now: Date;
} {
  let base: RetentionOptions = {};
  let explicitStore: RetentionStore | undefined;

  if (isRetentionStore(storeOrOptions)) {
    explicitStore = storeOrOptions;
  } else if (isRecord(storeOrOptions)) {
    const record = storeOrOptions as Record<string, unknown>;
    if (looksLikeEnv(record)) {
      base = { env: record as ArtifactEnv };
    } else {
      base = record as RetentionOptions;
    }
  }

  if (typeof maybeOptions === "number") {
    base = mergeOptions(base, { days: maybeOptions });
  } else if (isRecord(maybeOptions)) {
    base = mergeOptions(base, maybeOptions as RetentionOptions);
  }

  const optionStore =
    (base.store as RetentionStore | undefined) ??
    (base.artifactStore as RetentionStore | undefined) ??
    (base.artifact_store as RetentionStore | undefined);
  if (optionStore !== undefined) explicitStore = optionStore;

  const env = base.env ?? process.env;
  const source = base as Record<string, unknown>;
  const explicitDays =
    parseRetentionDays(base.days) ?? parseRetentionDays(base.retentionDays);

  let store: RetentionStore;
  if (explicitStore !== undefined) {
    store = explicitStore;
  } else {
    const configuredRoot = firstTrimmedString(source, [
      "root",
      "dir",
      "baseDir",
      "artifactsDir",
      "artifacts_dir",
    ]);
    const storeOptions: ArtifactStoreOptions = { env };
    if (configuredRoot !== undefined) storeOptions.root = configuredRoot;
    store = new ArtifactStore(storeOptions);
  }

  let days: number;
  if (explicitDays !== undefined) {
    days = explicitDays;
  } else if (base.env !== undefined) {
    days = resolveRetentionDays(env);
  } else if (typeof store.retentionDays === "number" && Number.isFinite(store.retentionDays)) {
    days = store.retentionDays;
  } else {
    days = resolveRetentionDays(env);
  }

  const now = resolveNow(base.now, new Date());
  return { store, days, now };
}

/**
 * Runs one retention pass: deletes artifacts with mtime strictly before the
 * cutoff and returns `{ scanned, deleted, kept, cutoff, retentionDays }`.
 */
export function runRetention(
  storeOrOptions?: RetentionStore | RetentionOptions | ArtifactEnv,
  maybeOptions?: RetentionOptions | number,
): RetentionResult {
  const { store, days, now } = resolveRetentionInput(storeOrOptions, maybeOptions);
  const cutoffMs = now.getTime() - days * MILLISECONDS_PER_DAY;
  const artifacts = store.list();
  let deleted = 0;
  for (const artifact of artifacts) {
    const createdMs = Date.parse(artifact.createdAt);
    if (!Number.isFinite(createdMs) || createdMs >= cutoffMs) continue;
    if (store.delete(artifact.tenantId, artifact.id)) deleted += 1;
  }
  return {
    scanned: artifacts.length,
    deleted,
    kept: artifacts.length - deleted,
    cutoff: new Date(cutoffMs).toISOString(),
    retentionDays: days,
  };
}

function extractOverrides(input: RetentionHandlerInput): RetentionOptions {
  if (input === undefined) return {};
  if (typeof input === "number") return { days: input };
  if (Array.isArray(input)) {
    const first = input[0];
    if (!isRecord(first)) return {};
    if (isRecord(first.data)) return first.data as RetentionOptions;
    return looksLikeEnv(first) ? { env: first as ArtifactEnv } : (first as RetentionOptions);
  }
  if (isRecord(input)) {
    const record = input as Record<string, unknown>;
    if (
      isRecord(record.data) &&
      !OPTION_KEYS.some((key) => key in record)
    ) {
      return record.data as RetentionOptions;
    }
    if (looksLikeEnv(record)) return { env: record as ArtifactEnv };
    return record as RetentionOptions;
  }
  return {};
}

export type RetentionHandler = (input?: RetentionHandlerInput) => RetentionResult;

/**
 * Wraps retention for job-style invocation: accepts direct override options or
 * a pg-boss-style job array whose first `data` supplies overrides.
 */
export function createRetentionHandler(
  storeOrOptions?: RetentionStore | RetentionOptions | ArtifactEnv,
  maybeOptions?: RetentionOptions | number,
): RetentionHandler {
  const base: RetentionOptions = isRetentionStore(storeOrOptions)
    ? { store: storeOrOptions }
    : isRecord(storeOrOptions)
      ? looksLikeEnv(storeOrOptions as Record<string, unknown>)
        ? { env: storeOrOptions as ArtifactEnv }
        : (storeOrOptions as RetentionOptions)
      : {};
  const normalizedBase =
    typeof maybeOptions === "number"
      ? mergeOptions(base, { days: maybeOptions })
      : isRecord(maybeOptions)
        ? mergeOptions(base, maybeOptions as RetentionOptions)
        : base;

  return (input?: RetentionHandlerInput): RetentionResult => {
    const overrides = extractOverrides(input);
    return runRetention(mergeOptions(normalizedBase, overrides));
  };
}
