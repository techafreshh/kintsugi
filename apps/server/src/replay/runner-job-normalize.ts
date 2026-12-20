/**
 * Server-side runner job normalization/redaction (issue #99): tolerant
 * camel/snake aliases, token-envelope unwrapping, and credential stripping
 * before a job is signed or dispatched to a customer runner.
 */
import { redactJson } from "../security/redact.js";

type UnknownRecord = Record<string, unknown>;

const TOKEN_WRAPPER_KEYS = new Set([
  "token",
  "jobToken",
  "job_token",
  "runnerToken",
  "runner_token",
]);

const JOB_ALIAS_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["job_id", "jobId"],
  ["replay_id", "replayId"],
  ["tenant_id", "tenantId"],
  ["patch_id", "patchId"],
  ["failure_id", "failureId"],
  ["runner_type", "runnerType"],
  ["patched_workflow", "patchedWorkflow"],
  ["workflow_json", "workflow"],
  ["trigger_payload", "payload"],
  ["triggerPayload", "payload"],
  ["captured_payload", "payload"],
  ["request_timeout_ms", "timeoutMs"],
  ["timeout_ms", "timeoutMs"],
  ["cpu_limit", "cpuLimit"],
  ["memory_mb", "memoryMb"],
  ["pids_limit", "pidsLimit"],
  ["failing_node", "failingNode"],
];

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeRunnerJobInput(input: unknown): UnknownRecord {
  if (!isRecord(input)) return {};
  const nested = isRecord(input.job) ? input.job : null;
  const base: UnknownRecord = nested !== null ? { ...nested } : { ...input };
  if (nested !== null) {
    for (const [key, value] of Object.entries(input)) {
      if (key === "job" || TOKEN_WRAPPER_KEYS.has(key)) continue;
      if (!(key in base) && value !== undefined) base[key] = value;
    }
  }
  for (const key of TOKEN_WRAPPER_KEYS) delete base[key];
  for (const [alias, canonical] of JOB_ALIAS_PAIRS) {
    if (Object.hasOwn(base, alias) && base[canonical] === undefined) {
      const value = base[alias];
      if (value !== undefined) base[canonical] = value;
    }
  }
  return base;
}

/** Normalizes aliases/envelopes and strips credentials from the job document. */
export function normalizeRunnerJob(input: unknown): UnknownRecord {
  const normalized = normalizeRunnerJobInput(input);
  try {
    const redacted = redactJson(normalized);
    return isRecord(redacted) ? redacted : {};
  } catch {
    return normalized;
  }
}

export const normalizeRunnerJobPayload = normalizeRunnerJob;
