/**
 * Tolerant artifact-link derivation for failure detail payloads (issues #105,
 * #372): failure-level artifact keys, patch snapshots, and replay logs.
 */
import type { FailureDetailArtifact } from "@/features/failures/detail/types";
import {
  isRecord,
  stringFrom,
  type UnknownRecord,
} from "@/features/failures/detail/parse-values";
import {
  artifactApiPath,
  artifactIdFromKey,
} from "@/features/failures/detail/paths";

const FAILURE_ARTIFACT_FIELDS: ReadonlyArray<
  readonly [readonly string[], string]
> = [
  [["artifact_key", "artifactKey"], "Raw payload"],
  [["payload_object_key", "payloadObjectKey"], "Redacted payload"],
  [["timeline_object_key", "timelineObjectKey"], "Timeline"],
  [["execution_object_key", "executionObjectKey"], "Execution"],
  [["workflow_object_key", "workflowObjectKey"], "Workflow"],
  [["snapshot_artifact_key", "snapshotArtifactKey"], "Snapshot"],
];

/** Reads a replay's stored logs key, checking top-level then nested `result`. */
export function replayLogsKey(value: unknown): string | null {
  if (!isRecord(value)) return null;
  const record: UnknownRecord = value;
  const nested = isRecord(record.result) ? [record.result] : [];
  return stringFrom([record, ...nested], ["logs_object_key", "logsObjectKey"]);
}

/**
 * Derives deduped artifact links from failure fields, patch snapshots, and
 * replay logs; malformed keys are skipped and the first label wins.
 */
export function parseArtifacts(
  value: UnknownRecord,
  rawPatches: unknown,
  rawReplays: unknown,
): FailureDetailArtifact[] {
  const artifacts: FailureDetailArtifact[] = [];
  const seen = new Set<string>();
  const add = (sourceKey: string | null, label: string): void => {
    if (sourceKey === null) return;
    const id = artifactIdFromKey(sourceKey);
    if (id === null || seen.has(id)) return;
    seen.add(id);
    artifacts.push({ id, label, href: artifactApiPath(id), sourceKey });
  };
  for (const [keys, label] of FAILURE_ARTIFACT_FIELDS) {
    add(stringFrom([value], keys), label);
  }
  if (Array.isArray(rawPatches)) {
    for (const entry of rawPatches) {
      if (!isRecord(entry)) continue;
      add(
        stringFrom([entry], ["snapshot_artifact_key", "snapshotArtifactKey"]),
        "Patch snapshot",
      );
    }
  }
  if (Array.isArray(rawReplays)) {
    for (const entry of rawReplays) {
      if (!isRecord(entry)) continue;
      add(replayLogsKey(entry), "Replay logs");
    }
  }
  return artifacts;
}
