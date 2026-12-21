/**
 * v2 API configuration parsed once at startup. Mirrors `resolvePort` in
 * `src/config/settings.ts`: blank or invalid values fall back to the default
 * instead of crashing startup.
 */
import { normalizePublicBaseUrl } from "./instances/hook-url.js";

export const DEFAULT_PORT = 8080;
export const DEFAULT_DATABASE_URL = "postgres://kintsugi@127.0.0.1:5432/kintsugi";

export interface ServerConfig {
  port: number;
  databaseUrl: string;
  publicUrl: string | undefined;
}

/**
 * `PORT` wins when it holds an integer in 1..65535; anything else yields 8080.
 */
export function resolvePort(env: Partial<Record<"PORT", string | undefined>> = process.env): number {
  const value = env.PORT;
  if (value === undefined) return DEFAULT_PORT;
  const trimmed = value.trim();
  if (trimmed === "") return DEFAULT_PORT;
  const port = Number(trimmed);
  if (Number.isInteger(port) && port >= 1 && port <= 65535) return port;
  return DEFAULT_PORT;
}

function trimmedOr(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === "" ? fallback : trimmed;
}

type DatabaseEnv = Partial<
  Record<
    | "DATABASE_URL"
    | "POSTGRES_HOST"
    | "POSTGRES_USER"
    | "POSTGRES_PASSWORD"
    | "POSTGRES_DB"
    | "POSTGRES_PORT",
    string | undefined
  >
>;

/**
 * Explicit `DATABASE_URL` wins after trimming; when unset or blank, build the
 * local URL from `POSTGRES_*` (defaulting identifiers and port, including an
 * encoded password only when non-blank). The v2 API health route never opens
 * this connection, so startup stays DB-free.
 */
export function resolveDatabaseUrl(env: DatabaseEnv = process.env): string {
  const explicit = trimmedOr(env.DATABASE_URL, "");
  if (explicit !== "") return explicit;
  const host = trimmedOr(env.POSTGRES_HOST, "127.0.0.1");
  const user = encodeURIComponent(trimmedOr(env.POSTGRES_USER, "kintsugi"));
  const password = trimmedOr(env.POSTGRES_PASSWORD, "");
  const port = trimmedOr(env.POSTGRES_PORT, "5432");
  const database = encodeURIComponent(trimmedOr(env.POSTGRES_DB, "kintsugi"));
  const auth = password === "" ? user : `${user}:${encodeURIComponent(password)}`;
  return `postgres://${auth}@${host}:${port}/${database}`;
}

/**
 * `KINTSUGI_PUBLIC_URL` is the authoritative public base for v2 hook URLs;
 * blank or invalid values are treated as unset so startup never fails.
 */
export function resolvePublicUrl(
  env: Partial<Record<"KINTSUGI_PUBLIC_URL", string | undefined>> = process.env,
): string | undefined {
  return normalizePublicBaseUrl(env.KINTSUGI_PUBLIC_URL) ?? undefined;
}

export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  return {
    port: resolvePort(env),
    databaseUrl: resolveDatabaseUrl(env),
    publicUrl: resolvePublicUrl(env),
  };
}
