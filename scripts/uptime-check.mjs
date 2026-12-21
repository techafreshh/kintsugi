import { realpathSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

export const DEFAULT_HEALTH_PORT = 8080;
export const DEFAULT_TIMEOUT_SECONDS = 5;
export const DEFAULT_INTERVAL_SECONDS = 60;

function envValue(env, key) {
  const value = env?.[key];
  return typeof value === "string" ? value : undefined;
}

/** `PORT` wins when it holds an integer in 1..65535; anything else yields 8080. */
export function resolvePort(env = process.env) {
  const value = envValue(env, "PORT");
  if (value === undefined) return DEFAULT_HEALTH_PORT;
  const trimmed = value.trim();
  if (trimmed === "") return DEFAULT_HEALTH_PORT;
  const port = Number(trimmed);
  if (Number.isInteger(port) && port >= 1 && port <= 65535) return port;
  return DEFAULT_HEALTH_PORT;
}

export function resolveHealthUrl(env = process.env) {
  const configured = envValue(env, "KINTSUGI_HEALTH_URL")?.trim();
  if (configured !== undefined && configured !== "") return configured;
  return `http://127.0.0.1:${resolvePort(env)}/healthz`;
}

function resolvePositiveSeconds(value, fallback) {
  if (value === undefined) return fallback;
  const trimmed = value.trim();
  if (trimmed === "") return fallback;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function resolveUptimeSettings(env = process.env) {
  const timeoutSeconds = resolvePositiveSeconds(
    envValue(env, "KINTSUGI_UPTIME_TIMEOUT_SECONDS"),
    DEFAULT_TIMEOUT_SECONDS,
  );
  const intervalSeconds = resolvePositiveSeconds(
    envValue(env, "KINTSUGI_UPTIME_INTERVAL_SECONDS"),
    DEFAULT_INTERVAL_SECONDS,
  );
  return {
    url: resolveHealthUrl(env),
    timeoutSeconds,
    intervalSeconds,
    timeoutMs: Math.max(1, Math.round(timeoutSeconds * 1000)),
    intervalMs: Math.max(1, Math.round(intervalSeconds * 1000)),
  };
}

export async function checkHealth(url, timeoutMs) {
  const started = Date.now();
  const elapsed = () => Math.max(0, Date.now() - started);
  let response;
  try {
    response = await fetch(url, {
      method: "GET",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    const isTimeout = name === "TimeoutError" || name === "AbortError";
    return {
      ok: false,
      status: null,
      url,
      duration_ms: elapsed(),
      error: isTimeout ? "timeout" : "network_error",
    };
  }

  if (response.status !== 200) {
    const body = response.body;
    if (body) await body.cancel().catch(() => {});
    return {
      ok: false,
      status: response.status,
      url,
      duration_ms: elapsed(),
      error: `unexpected_status_${response.status}`,
    };
  }

  let body;
  try {
    body = await response.json();
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      return {
        ok: false,
        status: response.status,
        url,
        duration_ms: elapsed(),
        error: "timeout",
      };
    }
    return {
      ok: false,
      status: response.status,
      url,
      duration_ms: elapsed(),
      error: "unexpected_body",
    };
  }

  const validBody =
    body !== null && typeof body === "object" && !Array.isArray(body) && body.ok === true;
  if (!validBody) {
    return {
      ok: false,
      status: response.status,
      url,
      duration_ms: elapsed(),
      error: "unexpected_body",
    };
  }

  return {
    ok: true,
    status: response.status,
    url,
    duration_ms: elapsed(),
  };
}

export function logCheckResult(result) {
  const line = {
    ts: new Date().toISOString(),
    level: result.ok ? "info" : "error",
    msg: result.ok ? "healthcheck ok" : "healthcheck failed",
    service: "uptime",
    url: result.url,
    status: result.status,
    duration_ms: result.duration_ms,
  };
  if (result.error !== undefined) line.error = result.error;
  const text = `${JSON.stringify(line)}\n`;
  if (result.ok) process.stdout.write(text);
  else process.stderr.write(text);
}

function waitInterruptible(ms, setWake) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      setWake(null);
      resolve();
    }, ms);
    setWake(() => {
      clearTimeout(timer);
      setWake(null);
      resolve();
    });
  });
}

async function runLoop(settings) {
  let stopped = false;
  let wakeUp = null;
  const requestStop = () => {
    stopped = true;
    if (wakeUp) wakeUp();
  };
  process.once("SIGINT", requestStop);
  process.once("SIGTERM", requestStop);
  try {
    while (!stopped) {
      const result = await checkHealth(settings.url, settings.timeoutMs);
      logCheckResult(result);
      if (stopped) break;
      await waitInterruptible(settings.intervalMs, (wake) => {
        wakeUp = wake;
      });
    }
    return 0;
  } finally {
    process.removeListener("SIGINT", requestStop);
    process.removeListener("SIGTERM", requestStop);
  }
}

export async function runUptime(argv = [], env = process.env) {
  const settings = resolveUptimeSettings(env);
  if (!argv.includes("--loop")) {
    const result = await checkHealth(settings.url, settings.timeoutMs);
    logCheckResult(result);
    return result.ok ? 0 : 1;
  }
  return runLoop(settings);
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    const entry = pathToFileURL(realpathSync(process.argv[1])).href;
    const self = pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href;
    return entry === self;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  runUptime(process.argv.slice(2), process.env)
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      const line = {
        ts: new Date().toISOString(),
        level: "error",
        msg: "healthcheck crashed",
        service: "uptime",
        url: resolveHealthUrl(process.env),
        status: null,
        duration_ms: 0,
        error: message || "unexpected_error",
      };
      process.stderr.write(`${JSON.stringify(line)}\n`);
      process.exitCode = 1;
    });
}
