/**
 * v2 API configuration parsed once at startup. Mirrors `resolvePort` in
 * `src/config/settings.ts`: blank or invalid values fall back to the default
 * instead of crashing startup.
 */
export const DEFAULT_PORT = 8080;
export const DEFAULT_DATABASE_URL = "postgres://kintsugi:kintsugi@127.0.0.1:5432/kintsugi";

export interface ServerConfig {
  port: number;
  databaseUrl: string;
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

/**
 * `DATABASE_URL` trims to nothing -> local default URL. The v2 API health
 * route never opens this connection, so startup stays DB-free.
 */
export function resolveDatabaseUrl(
  env: Partial<Record<"DATABASE_URL", string | undefined>> = process.env,
): string {
  const value = env.DATABASE_URL;
  if (value === undefined) return DEFAULT_DATABASE_URL;
  const trimmed = value.trim();
  return trimmed === "" ? DEFAULT_DATABASE_URL : trimmed;
}

export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  return {
    port: resolvePort(env),
    databaseUrl: resolveDatabaseUrl(env),
  };
}
