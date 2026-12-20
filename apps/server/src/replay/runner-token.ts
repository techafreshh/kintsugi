/**
 * Short-lived HS256 runner job tokens (issue #99): canonical detached-job
 * digests, signer, and verifier with constant-time signature checks. The
 * standalone runner binary mirrors this exact wire protocol.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { RunnerClientError } from "./runner-errors.js";
import {
  normalizeRunnerJob,
  normalizeRunnerJobInput,
} from "./runner-job-normalize.js";

export const RUNNER_TOKEN_ALGORITHM = "HS256";
export const DEFAULT_RUNNER_TOKEN_TTL_SECONDS = 300;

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

export interface RunnerTokenClaims extends UnknownRecord {
  iat?: number;
  exp?: number;
}

export interface VerifiedRunnerJobToken {
  ok: true;
  header: UnknownRecord;
  claims: RunnerTokenClaims;
  payload: RunnerTokenClaims;
  job: UnknownRecord;
  iat: number;
  exp: number;
  detached: boolean;
}

export interface RejectedRunnerJobToken {
  ok: false;
  reason: RunnerTokenFailureReason;
  error: string;
  status: number;
}

export type RunnerJobTokenVerification =
  | VerifiedRunnerJobToken
  | RejectedRunnerJobToken;

export interface RunnerJobTokenOptions {
  secret?: string;
  tokenSecret?: string;
  ttlSeconds?: number;
  ttl?: number;
  now?: Date | number | string;
  clock?: () => Date | number | string;
  detached?: boolean;
  claims?: UnknownRecord;
  tokenId?: string;
  env?: NodeJS.ProcessEnv;
}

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

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function trimmed(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Deterministic JSON with sorted object keys, used for detached job digests. */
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

function base64urlEncode(value: string | Buffer): string {
  return Buffer.from(value).toString("base64url");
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

function signatureFor(secret: string, signingInput: string): Buffer {
  return createHmac("sha256", secret).update(signingInput, "utf8").digest();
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

function resolveNowSeconds(
  options: RunnerJobTokenOptions | RunnerTokenVerifyOptions,
): number {
  if (typeof options.clock === "function") return toEpochSeconds(options.clock());
  if (options.now !== undefined) return toEpochSeconds(options.now);
  return Math.floor(Date.now() / 1000);
}

function resolveTokenSecret(
  secretOrOptions: string | RunnerJobTokenOptions | RunnerTokenVerifyOptions | undefined,
): { secret: string; options: RunnerJobTokenOptions & RunnerTokenVerifyOptions } {
  if (typeof secretOrOptions === "string") {
    return { secret: secretOrOptions.trim(), options: {} };
  }
  const options = isRecord(secretOrOptions)
    ? (secretOrOptions as RunnerJobTokenOptions & RunnerTokenVerifyOptions)
    : {};
  const sourceEnv = options.env ?? process.env;
  const secret =
    trimmed(options.secret ?? options.tokenSecret) ||
    trimmed(sourceEnv.KINTSUGI_RUNNER_TOKEN_SECRET);
  return { secret, options };
}

function errorResult(
  reason: RunnerTokenFailureReason,
  error: string,
  status = 401,
): RejectedRunnerJobToken {
  return { ok: false, reason, error, status };
}

function parseTtlOption(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string") {
    const text = value.trim();
    if (text === "") return undefined;
    const numeric = Number(text);
    return Number.isFinite(numeric) ? numeric : undefined;
  }
  return undefined;
}

export function signRunnerJobToken(
  job: unknown,
  secretOrOptions?: string | RunnerJobTokenOptions,
  extraOptions?: RunnerJobTokenOptions,
): string {
  const resolved = resolveTokenSecret(secretOrOptions);
  const options: RunnerJobTokenOptions = {
    ...resolved.options,
    ...(isRecord(extraOptions) ? extraOptions : {}),
  };
  const sourceEnv = options.env ?? process.env;
  const secret =
    resolved.secret ||
    trimmed(options.secret ?? options.tokenSecret) ||
    trimmed(sourceEnv.KINTSUGI_RUNNER_TOKEN_SECRET);
  if (secret === "") {
    throw new RunnerClientError("runner token secret is not configured", {
      code: "missing_secret",
      status: null,
    });
  }
  const normalizedJob = normalizeRunnerJob(job);
  const nowSeconds = resolveNowSeconds(options);
  const envTtl = parseTtlOption(sourceEnv.KINTSUGI_RUNNER_TOKEN_TTL_SECONDS);
  const ttl =
    parseTtlOption(options.ttlSeconds) ??
    parseTtlOption(options.ttl) ??
    envTtl ??
    DEFAULT_RUNNER_TOKEN_TTL_SECONDS;
  const header = { alg: RUNNER_TOKEN_ALGORITHM, typ: "JWT" };
  const payload: UnknownRecord = {};
  if (isRecord(options.claims)) Object.assign(payload, options.claims);
  if (options.detached === true) {
    for (const key of [
      "jobId",
      "job_id",
      "replayId",
      "replay_id",
      "tenantId",
      "tenant_id",
      "patchId",
      "patch_id",
      "failureId",
      "failure_id",
      "runnerType",
      "runner_type",
    ]) {
      if (normalizedJob[key] !== undefined) payload[key] = normalizedJob[key];
    }
    // Digest the exact job document the caller supplies; the runner verifier
    // hashes the exact body it receives, and the HTTP client sends the
    // normalized job it signs here.
    const digest = runnerJobDigest(isRecord(job) ? job : normalizedJob);
    payload.jobDigest = digest;
    payload.job_digest = digest;
    payload.detached = true;
  } else {
    for (const [key, value] of Object.entries(normalizedJob)) {
      if (!RESERVED_CLAIMS.has(key)) payload[key] = value;
    }
    payload.job = normalizedJob;
  }
  payload.iat = nowSeconds;
  payload.exp = Math.floor(nowSeconds + ttl);
  if (typeof options.tokenId === "string" && options.tokenId.trim() !== "") {
    payload.jti = options.tokenId.trim();
  }
  const encodedHeader = base64urlEncode(JSON.stringify(header));
  const encodedPayload = base64urlEncode(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = base64urlEncode(signatureFor(secret, signingInput));
  return `${signingInput}.${signature}`;
}

function digestCandidates(value: unknown): string[] {
  if (value === undefined) return [];
  const candidates = new Set<string>();
  const payloads = [value];
  if (isRecord(value) && isRecord(value.job)) payloads.push(value.job);
  for (const candidate of payloads) {
    candidates.add(runnerJobDigest(candidate));
    try {
      candidates.add(
        createHash("sha256").update(JSON.stringify(candidate), "utf8").digest("hex"),
      );
    } catch {
      // Non-serializable test values still fall back to canonical digests.
    }
  }
  return [...candidates];
}

function firstDigestClaim(payload: UnknownRecord): string | null {
  for (const key of [
    "jobDigest",
    "job_digest",
    "jobHash",
    "job_hash",
    "bodySha256",
    "body_sha256",
    "bodyHash",
    "body_hash",
    "digest",
  ]) {
    const value = payload[key];
    if (typeof value === "string" && value.trim() !== "") {
      return value.trim().toLowerCase();
    }
  }
  return null;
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

function deriveJobFromClaims(
  claims: UnknownRecord,
  supplied: UnknownRecord | null,
): UnknownRecord {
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
  clockOrOptions?: RunnerTokenVerifyOptions,
): RunnerJobTokenVerification {
  const resolved = resolveTokenSecret(secretOrOptions);
  const options: RunnerTokenVerifyOptions = {
    ...resolved.options,
    ...(isRecord(clockOrOptions) ? clockOrOptions : {}),
  };
  const suppliedJob = asJobRecord(options.job) ?? asJobRecord(options.body);
  const sourceEnv = options.env ?? process.env;
  const secret =
    resolved.secret ||
    trimmed(options.secret ?? options.tokenSecret) ||
    trimmed(sourceEnv.KINTSUGI_RUNNER_TOKEN_SECRET);
  if (secret === "") {
    return errorResult("missing_secret", "runner token secret is not configured");
  }
  if (typeof token !== "string" || token.trim() === "") {
    return errorResult("missing_token", "runner job token is missing");
  }
  let raw = token.trim();
  if (/^bearer\s+/i.test(raw)) raw = raw.replace(/^bearer\s+/i, "").trim();
  if (raw === "") return errorResult("missing_token", "runner job token is missing");

  const parts = raw.split(".");
  if (parts.length !== 3) return errorResult("malformed", "runner job token is malformed");
  const [encodedHeader, encodedPayload, encodedSignature] = parts as [
    string,
    string,
    string,
  ];
  const headerBuffer = decodeBase64url(encodedHeader);
  const payloadBuffer = decodeBase64url(encodedPayload);
  const signatureBuffer = decodeBase64url(encodedSignature);
  if (headerBuffer === null || payloadBuffer === null || signatureBuffer === null) {
    return errorResult("malformed", "runner job token is malformed");
  }
  const header = parseJsonObject(headerBuffer);
  const payload = parseJsonObject(payloadBuffer);
  if (header === null || payload === null) {
    return errorResult("malformed", "runner job token is malformed");
  }
  if (String(header.alg ?? "").toUpperCase() !== RUNNER_TOKEN_ALGORITHM) {
    return errorResult("unsupported_alg", "runner job token uses an unsupported algorithm");
  }
  const expectedSignature = signatureFor(secret, `${encodedHeader}.${encodedPayload}`);
  if (
    signatureBuffer.length !== expectedSignature.length ||
    !timingSafeEqual(signatureBuffer, expectedSignature)
  ) {
    return errorResult("invalid_signature", "runner job token signature is invalid");
  }
  const iatValue = payload.iat;
  const expValue = payload.exp;
  if (typeof expValue !== "number" || !Number.isFinite(expValue)) {
    return errorResult("missing_exp", "runner job token is missing expiration");
  }
  if (
    iatValue !== undefined &&
    (typeof iatValue !== "number" || !Number.isFinite(iatValue))
  ) {
    return errorResult("malformed", "runner job token has invalid iat");
  }
  const now = resolveNowSeconds(options);
  const skew = Math.max(0, Number(options.maxSkewSeconds ?? 5));
  if (typeof iatValue === "number" && iatValue > now + skew) {
    return errorResult("not_yet_valid", "runner job token is not valid yet");
  }
  if (now >= expValue) {
    return errorResult("expired", "runner job token has expired");
  }

  const digest = firstDigestClaim(payload);
  let job: UnknownRecord;
  let detached = false;
  if (digest !== null) {
    detached = true;
    const candidateSource = suppliedJob ?? (isRecord(payload.job) ? payload.job : null);
    if (candidateSource === null) {
      return errorResult("missing_job", "runner job body is required for detached token", 400);
    }
    const candidates = digestCandidates(candidateSource);
    if (isRecord(payload.job)) candidates.push(...digestCandidates(payload.job));
    if (!candidates.includes(digest)) {
      return errorResult("digest_mismatch", "runner job body does not match token digest");
    }
    job = normalizeRunnerJobInput(candidateSource);
  } else {
    job = deriveJobFromClaims(payload, suppliedJob);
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
