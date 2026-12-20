/**
 * Standalone runner token verification (issue #99): mirrors the server's
 * HS256 signing protocol with constant-time signature comparison, iat/exp
 * checks, and detached canonical SHA-256 job digest verification.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const RUNNER_TOKEN_ALGORITHM = "HS256";

type UnknownRecord = Record<string, unknown>;

export type RunnerTokenFailureReason =
  | "missing_token"
  | "missing_secret"
  | "malformed"
  | "unsupported_alg"
  | "invalid_signature"
  | "missing_exp"
  | "expired"
  | "not_yet_valid"
  | "digest_mismatch"
  | "missing_job";

export interface VerifiedRunnerToken {
  ok: true;
  header: UnknownRecord;
  claims: UnknownRecord;
  payload: UnknownRecord;
  job: UnknownRecord;
  iat: number;
  exp: number;
  detached: boolean;
}

export interface RejectedRunnerToken {
  ok: false;
  reason: RunnerTokenFailureReason;
  error: string;
  status: number;
}

export type RunnerTokenVerification = VerifiedRunnerToken | RejectedRunnerToken;

export interface RunnerTokenVerifyOptions {
  secret?: string;
  tokenSecret?: string;
  job?: unknown;
  body?: unknown;
  now?: Date | number | string;
  clock?: () => Date | number | string;
  maxSkewSeconds?: number;
  env?: NodeJS.ProcessEnv;
}

const RESERVED_CLAIMS = new Set([
  "iat",
  "exp",
  "nbf",
  "jti",
  "iss",
  "sub",
  "aud",
  "alg",
  "typ",
  "job",
  "detached",
  "jobDigest",
  "job_digest",
  "jobHash",
  "job_hash",
  "bodyHash",
  "body_hash",
  "bodySha256",
  "body_sha256",
  "digest",
]);

const DIGEST_KEYS = [
  "jobDigest",
  "job_digest",
  "jobHash",
  "job_hash",
  "bodySha256",
  "body_sha256",
  "bodyHash",
  "body_hash",
  "digest",
] as const;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function trimmed(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") {
    return Number.isFinite(value) ? JSON.stringify(value) : "null";
  }
  if (typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "bigint") return JSON.stringify(String(value));
  if (Array.isArray(value)) {
    return `[${value.map((entry) => (entry === undefined ? "null" : canonicalJson(entry))).join(",")}]`;
  }
  if (typeof value === "object") {
    const record = value as UnknownRecord;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  return "null";
}

export function runnerJobDigest(job: unknown): string {
  return createHash("sha256").update(canonicalJson(job), "utf8").digest("hex");
}

function decodeBase64url(value: string): Buffer | null {
  if (value === "" || !/^[A-Za-z0-9_-]+={0,2}$/.test(value)) return null;
  try {
    const stripped = value.replace(/=+$/, "");
    const buffer = Buffer.from(stripped, "base64url");
    return buffer.toString("base64url") === stripped ? buffer : null;
  } catch {
    return null;
  }
}

function parseJsonObject(buffer: Buffer): UnknownRecord | null {
  try {
    const parsed = JSON.parse(buffer.toString("utf8")) as unknown;
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function toEpochSeconds(value: Date | number | string): number {
  if (value instanceof Date) return Math.floor(value.getTime() / 1000);
  if (typeof value === "number") {
    const ms = value > 100_000_000_000 ? value : value * 1000;
    return Math.floor(ms / 1000);
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : Math.floor(Date.now() / 1000);
}

function resolveNow(options: RunnerTokenVerifyOptions): number {
  if (typeof options.clock === "function") return toEpochSeconds(options.clock());
  if (options.now !== undefined) return toEpochSeconds(options.now);
  return Math.floor(Date.now() / 1000);
}

function reject(
  reason: RunnerTokenFailureReason,
  error: string,
  status = 401,
): RejectedRunnerToken {
  return { ok: false, reason, error, status };
}

function normalizeSecretInput(
  secretOrOptions: string | RunnerTokenVerifyOptions | undefined,
  extra?: RunnerTokenVerifyOptions,
): { secret: string; options: RunnerTokenVerifyOptions } {
  if (typeof secretOrOptions === "string") {
    return {
      secret: secretOrOptions.trim(),
      options: isRecord(extra) ? extra : {},
    };
  }
  const base = isRecord(secretOrOptions) ? secretOrOptions : {};
  const options: RunnerTokenVerifyOptions = {
    ...base,
    ...(isRecord(extra) ? extra : {}),
  };
  const env = options.env ?? process.env;
  const secret =
    trimmed(options.secret ?? options.tokenSecret) ||
    trimmed(env.KINTSUGI_RUNNER_TOKEN_SECRET);
  return { secret, options };
}

function asJobRecord(value: unknown): UnknownRecord | null {
  if (isRecord(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return isRecord(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

function digestCandidates(value: unknown): string[] {
  const candidates = new Set<string>();
  const values = [value];
  if (isRecord(value) && isRecord(value.job)) values.push(value.job);
  for (const candidate of values) {
    candidates.add(runnerJobDigest(candidate));
    try {
      candidates.add(
        createHash("sha256").update(JSON.stringify(candidate), "utf8").digest("hex"),
      );
    } catch {
      // Non-serializable values still fall back to canonical digests.
    }
  }
  return [...candidates];
}

function deriveJob(claims: UnknownRecord, supplied: UnknownRecord | null): UnknownRecord {
  if (isRecord(claims.job)) return claims.job;
  const derived: UnknownRecord = {};
  for (const [key, value] of Object.entries(claims)) {
    if (!RESERVED_CLAIMS.has(key) && value !== undefined) derived[key] = value;
  }
  const hasContent = [
    "workflow",
    "patchedWorkflow",
    "patched_workflow",
    "payload",
    "cassette",
    "assertions",
    "limits",
    "caps",
  ].some((key) => Object.hasOwn(derived, key));
  if (hasContent || supplied === null) return derived;
  return { ...derived, ...supplied };
}

export function verifyRunnerJobToken(
  token: unknown,
  secretOrOptions?: string | RunnerTokenVerifyOptions,
  extraOptions?: RunnerTokenVerifyOptions,
): RunnerTokenVerification {
  const { secret, options } = normalizeSecretInput(secretOrOptions, extraOptions);
  if (secret === "") {
    return reject("missing_secret", "runner token secret is not configured");
  }
  if (typeof token !== "string" || token.trim() === "") {
    return reject("missing_token", "runner job token is missing");
  }
  let raw = token.trim();
  if (/^bearer\s+/i.test(raw)) raw = raw.replace(/^bearer\s+/i, "").trim();
  if (raw === "") return reject("missing_token", "runner job token is missing");
  const parts = raw.split(".");
  if (parts.length !== 3) return reject("malformed", "runner job token is malformed");
  const [encodedHeader, encodedPayload, encodedSignature] = parts as [
    string,
    string,
    string,
  ];
  const headerBuffer = decodeBase64url(encodedHeader);
  const payloadBuffer = decodeBase64url(encodedPayload);
  const signatureBuffer = decodeBase64url(encodedSignature);
  if (headerBuffer === null || payloadBuffer === null || signatureBuffer === null) {
    return reject("malformed", "runner job token is malformed");
  }
  const header = parseJsonObject(headerBuffer);
  const payload = parseJsonObject(payloadBuffer);
  if (header === null || payload === null) {
    return reject("malformed", "runner job token is malformed");
  }
  if (String(header.alg ?? "").toUpperCase() !== RUNNER_TOKEN_ALGORITHM) {
    return reject("unsupported_alg", "runner job token uses an unsupported algorithm");
  }
  const expected = createHmac("sha256", secret)
    .update(`${encodedHeader}.${encodedPayload}`, "utf8")
    .digest();
  if (signatureBuffer.length !== expected.length || !timingSafeEqual(signatureBuffer, expected)) {
    return reject("invalid_signature", "runner job token signature is invalid");
  }
  const iatValue = payload.iat;
  const expValue = payload.exp;
  if (typeof expValue !== "number" || !Number.isFinite(expValue)) {
    return reject("missing_exp", "runner job token is missing expiration");
  }
  if (
    iatValue !== undefined &&
    (typeof iatValue !== "number" || !Number.isFinite(iatValue))
  ) {
    return reject("malformed", "runner job token has invalid iat");
  }
  const now = resolveNow(options);
  const skew = Math.max(0, Number(options.maxSkewSeconds ?? 5));
  if (typeof iatValue === "number" && iatValue > now + skew) {
    return reject("not_yet_valid", "runner job token is not valid yet");
  }
  if (now >= expValue) return reject("expired", "runner job token has expired");

  const suppliedJob = asJobRecord(options.job) ?? asJobRecord(options.body);
  let digest: string | null = null;
  for (const key of DIGEST_KEYS) {
    const value = payload[key];
    if (typeof value === "string" && value.trim() !== "") {
      digest = value.trim().toLowerCase();
      break;
    }
  }
  let job: UnknownRecord;
  let detached = false;
  if (digest !== null) {
    detached = true;
    const candidateSource =
      suppliedJob ?? (isRecord(payload.job) ? payload.job : null);
    if (candidateSource === null) {
      return reject(
        "missing_job",
        "runner job body is required for detached token",
        400,
      );
    }
    const candidates = digestCandidates(candidateSource);
    if (isRecord(payload.job)) candidates.push(...digestCandidates(payload.job));
    if (!candidates.includes(digest)) {
      return reject("digest_mismatch", "runner job body does not match token digest");
    }
    job = candidateSource;
  } else {
    job = deriveJob(payload, suppliedJob);
  }
  const iat = typeof iatValue === "number" ? iatValue : now;
  return {
    ok: true,
    header,
    claims: payload,
    payload,
    job,
    iat,
    exp: expValue,
    detached,
  };
}

export const verifyRunnerToken = verifyRunnerJobToken;
export const parseRunnerJobToken = verifyRunnerJobToken;
