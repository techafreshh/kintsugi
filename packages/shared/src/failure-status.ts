/**
 * PRD §7.8 failure status pill vocabulary shared by the failures list UI and
 * the server list filter. Pure string rules: no Node, framework, or I/O
 * imports. Legacy persisted tokens map onto the PRD pills at presentation and
 * filter time so stored lifecycle states stay unchanged.
 */

export const FAILURE_STATUS_PILLS = [
  "new",
  "diagnosing",
  "diagnosed",
  "patch_ready",
  "replaying",
  "replay_passed",
  "replay_failed",
  "awaiting_approval",
  "publishing",
  "published",
  "verified",
  "rolled_back",
  "dismissed",
] as const;

export type FailureStatusPill = (typeof FAILURE_STATUS_PILLS)[number];

const PILL_SET = new Set<string>(FAILURE_STATUS_PILLS);

const LEGACY_ALIASES: Readonly<Record<string, FailureStatusPill>> = {
  received: "new",
  patching: "patch_ready",
  patched: "patch_ready",
  verifying: "replaying",
  promoted: "published",
  failed: "replay_failed",
  flagged: "awaiting_approval",
  rejected: "dismissed",
  reverted: "rolled_back",
};

const COLLAPSED_TOKENS: Readonly<Record<string, string>> = {
  awaitingapproval: "awaiting_approval",
  rolledback: "rolled_back",
  patchready: "patch_ready",
  replaypassed: "replay_passed",
  replayfailed: "replay_failed",
};

/** Normalizes a status token into the PRD pill vocabulary; unknown tokens
 * stay normalized so tolerant extra pills remain filterable. */
export function normalizeFailureStatus(value: string): string {
  const key = value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (key === "") return "";
  const collapsed = COLLAPSED_TOKENS[key] ?? key;
  if (PILL_SET.has(collapsed)) return collapsed;
  return LEGACY_ALIASES[collapsed] ?? collapsed;
}
