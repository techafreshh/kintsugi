/**
 * Pure instances screen reducers (issue #107): in-place create/rotate/
 * disconnect updates, latest-failure-per-instance selection, and row feedback
 * maps. Failures leave loaded rows untouched.
 */
import type {
  InstanceItem,
  InstanceLastEvent,
  InstanceRowFeedback,
  LastEventEntry,
} from "./types.js";

/** Inserts or replaces one instance row by id, preserving list order. */
export function applyInstanceUpdated(
  items: readonly InstanceItem[],
  incoming: InstanceItem,
): InstanceItem[] {
  let found = false;
  const next = items.map((item) => {
    if (item.id !== incoming.id) return item;
    found = true;
    return {
      ...item,
      ...incoming,
      label: incoming.label !== "" ? incoming.label : item.label,
      baseUrl: incoming.baseUrl !== "" ? incoming.baseUrl : item.baseUrl,
      status: incoming.status !== "unknown" ? incoming.status : item.status,
      deploymentType: incoming.deploymentType ?? item.deploymentType,
      healthStatus: incoming.healthStatus ?? item.healthStatus,
      lastCheckedAt: incoming.lastCheckedAt ?? item.lastCheckedAt,
      createdAt: incoming.createdAt ?? item.createdAt,
      updatedAt: incoming.updatedAt ?? item.updatedAt,
    };
  });
  if (!found) next.push(incoming);
  return next;
}

/** Applies a confirmed disconnect response to the loaded rows. */
export function applyDisconnectSuccess(
  items: readonly InstanceItem[],
  id: string,
  status: string,
): InstanceItem[] {
  return items.map((item) =>
    item.id === id
      ? { ...item, status: status.trim() === "" ? "disconnected" : status }
      : item,
  );
}

function timeValue(iso: string | null): number {
  if (iso === null) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Picks the newest failure row per instance for the list's Last event cell. */
export function latestFailureByInstance(
  entries: readonly LastEventEntry[],
): Record<string, InstanceLastEvent> {
  const latest: Record<string, InstanceLastEvent> = {};
  const latestAt: Record<string, number> = {};
  for (const entry of entries) {
    const at = timeValue(entry.createdAt);
    const current = latest[entry.instanceId];
    if (current === undefined || at >= (latestAt[entry.instanceId] ?? -1)) {
      latest[entry.instanceId] = {
        failureId: entry.failureId,
        status: entry.status,
        createdAt: entry.createdAt,
      };
      latestAt[entry.instanceId] = at;
    }
  }
  return latest;
}

export function setRowFeedback(
  feedback: Readonly<Record<string, InstanceRowFeedback>>,
  entry: InstanceRowFeedback,
): Record<string, InstanceRowFeedback> {
  return { ...feedback, [entry.instanceId]: entry };
}

export function clearRowFeedback(
  feedback: Readonly<Record<string, InstanceRowFeedback>>,
  instanceId: string,
): Record<string, InstanceRowFeedback> {
  if (!(instanceId in feedback)) {
    return feedback as Record<string, InstanceRowFeedback>;
  }
  const next = { ...feedback };
  delete next[instanceId];
  return next;
}
