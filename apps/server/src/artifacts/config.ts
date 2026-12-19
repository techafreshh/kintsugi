/**
 * Artifact-storage settings (issue #88). Mirrors `config.ts`: trimmed values,
 * blank/invalid entries fall back to deterministic defaults, and 0 is valid
 * for retention days.
 */
import { join, resolve } from "node:path";

export const ARTIFACTS_DIR_ENV = "KINTSUGI_ARTIFACTS_DIR";
export const ARTIFACT_RETENTION_DAYS_ENV = "KINTSUGI_ARTIFACT_RETENTION_DAYS";
export const RETENTION_DAYS_ENV_NAMES = [
  ARTIFACT_RETENTION_DAYS_ENV,
  "KINTSUGI_RETENTION_DAYS",
  "ARTIFACT_RETENTION_DAYS",
  "RETENTION_DAYS",
] as const;
export const DEFAULT_RETENTION_DAYS = 30;

export type ArtifactEnv = Record<string, string | undefined>;

export interface ArtifactSettings {
  artifactsDir: string;
  retentionDays: number;
}

function trimmed(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const result = value.trim();
  return result === "" ? undefined : result;
}

/**
 * Resolves the artifact volume root: configured `KINTSUGI_ARTIFACTS_DIR`
 * (relative paths resolve against cwd), else `<cwd>/data/artifacts`.
 */
export function resolveArtifactsDir(
  env: ArtifactEnv = process.env,
  cwd: string = process.cwd(),
): string {
  const configured = trimmed(env[ARTIFACTS_DIR_ENV]);
  if (configured !== undefined) return resolve(cwd, configured);
  return resolve(cwd, join("data", "artifacts"));
}

/** Parses a retention-days setting; non-finite or negative values are invalid. */
export function parseRetentionDays(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? value : undefined;
  }
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (text === "") return undefined;
  const parsed = Number(text);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

/**
 * Resolves the retention window in days from the primary env var, then the
 * documented fallbacks; blank/invalid values yield 30.
 */
export function resolveRetentionDays(env: ArtifactEnv = process.env): number {
  for (const name of RETENTION_DAYS_ENV_NAMES) {
    const parsed = parseRetentionDays(env[name]);
    if (parsed !== undefined) return parsed;
  }
  return DEFAULT_RETENTION_DAYS;
}

/** Loads both artifact settings from an environment record. */
export function loadArtifactSettings(env: ArtifactEnv = process.env): ArtifactSettings {
  return {
    artifactsDir: resolveArtifactsDir(env),
    retentionDays: resolveRetentionDays(env),
  };
}
