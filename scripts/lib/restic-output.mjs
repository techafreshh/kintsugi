#!/usr/bin/env node
/**
 * Pure restic output parsers (issue #116): extract a full snapshot id from
 * `restic backup --json` summary lines or `restic snapshots --json` arrays.
 * No network, database, or filesystem access beyond stdin/stdout when run as
 * a CLI: `node restic-output.mjs backup < output` / `... snapshots < output`.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const HEX_64 = /^[0-9a-fA-F]{64}$/;

function validId(value) {
  return typeof value === "string" && HEX_64.test(value);
}

export function parseBackupSnapshotId(text) {
  let fallback = null;
  for (const raw of String(text).split("\n")) {
    const line = raw.trim();
    if (line === "") continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (parsed === null || typeof parsed !== "object") continue;
    if (parsed.message_type === "summary" && validId(parsed.snapshot_id)) {
      return parsed.snapshot_id;
    }
    if (validId(parsed.snapshot_id)) fallback = parsed.snapshot_id;
  }
  if (fallback !== null) return fallback;
  throw new Error("restic backup output did not contain a full snapshot_id");
}

export function parseSnapshotList(text) {
  const trimmed = String(text).trim();
  if (trimmed === "") throw new Error("restic snapshots output was empty");
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const lines = trimmed.split("\n");
    const last = lines[lines.length - 1] ?? "";
    parsed = JSON.parse(last);
  }
  const snapshots = Array.isArray(parsed)
    ? parsed
    : parsed !== null && typeof parsed === "object" && Array.isArray(parsed.snapshots)
      ? parsed.snapshots
      : null;
  if (snapshots === null) throw new Error("restic snapshots output was not an array");
  if (snapshots.length === 0) throw new Error("restic repository has no snapshots");
  let best = null;
  let bestTime = Number.NEGATIVE_INFINITY;
  for (const snapshot of snapshots) {
    if (snapshot === null || typeof snapshot !== "object") continue;
    const id = validId(snapshot.id)
      ? snapshot.id
      : validId(snapshot.snapshot_id)
        ? snapshot.snapshot_id
        : null;
    if (id === null) continue;
    const time = typeof snapshot.time === "string" ? Date.parse(snapshot.time) : Number.NaN;
    const rank = Number.isFinite(time) ? time : snapshots.indexOf(snapshot);
    if (best === null || rank >= bestTime) {
      best = id;
      bestTime = rank;
    }
  }
  if (best === null) throw new Error("restic snapshots output contained no snapshot ids");
  return best;
}

function readStdin() {
  return new Promise((resolve, reject) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", reject);
  });
}

async function cli() {
  const mode = process.argv[2] ?? "backup";
  const input = await readStdin();
  const id =
    mode === "snapshots" ? parseSnapshotList(input) : parseBackupSnapshotId(input);
  process.stdout.write(`${id}\n`);
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isMainModule()) {
  cli().catch((error) => {
    process.stderr.write(
      `${JSON.stringify({
        ts: new Date().toISOString(),
        level: "error",
        msg: "restic output parse failed",
        service: "restic-output",
        error: error instanceof Error ? error.message : String(error),
      })}\n`,
    );
    process.exitCode = 1;
  });
}
