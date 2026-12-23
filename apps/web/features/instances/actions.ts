/**
 * Pure instance screen rules (issue #107): route/endpoint contracts, status
 * action visibility, confirmation copy, and onboarding validation. No React
 * or network imports.
 */
import type {
  InstanceAction,
  OnboardingFieldErrors,
  OnboardingValidation,
} from "./types.js";

/** Issue route contract; `/instances` renders the same screen from nav. */
export const INSTANCES_PATH = "/app/instances";
export const INSTANCES_NAV_PATH = "/instances";

export const INSTANCES_API_PATH = "/api/instances";

export function instanceEndpoint(id: string): string {
  return `${INSTANCES_API_PATH}/${encodeURIComponent(id)}`;
}

export function rotateKeyEndpoint(id: string): string {
  return `${instanceEndpoint(id)}/rotate-key`;
}

export function testFailureEndpoint(id: string): string {
  return `${instanceEndpoint(id)}/test-failure`;
}

export function errorWorkflowEndpoint(id: string): string {
  return `${instanceEndpoint(id)}/error-workflow`;
}

export function normalizeToken(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

export function isActiveInstance(status: string): boolean {
  return normalizeToken(status) === "active";
}

export function isDisconnectedInstance(status: string): boolean {
  return normalizeToken(status) === "disconnected";
}

/** Active instances can rotate/disconnect; disconnected rows are read-only. */
export function availableInstanceActions(
  status: string,
): readonly InstanceAction[] {
  return isActiveInstance(status) ? ["rotate", "disconnect"] : [];
}

export type InstanceButtonVariant =
  | "default"
  | "outline"
  | "destructive-outline";

export interface InstanceActionCopy {
  action: InstanceAction;
  label: string;
  confirmLabel: string;
  pendingLabel: string;
  rowVariant: InstanceButtonVariant;
  dialogVariant: InstanceButtonVariant;
  title: string;
  description: string;
}

const ACTION_COPY: Record<InstanceAction, InstanceActionCopy> = {
  rotate: {
    action: "rotate",
    label: "Rotate key",
    confirmLabel: "Confirm rotate key",
    pendingLabel: "Rotating…",
    rowVariant: "outline",
    dialogVariant: "outline",
    title: "Rotate this instance's credentials?",
    description:
      "Rotation re-encrypts the stored n8n API key and issues a new webhook secret. The previous hook secret stops validating immediately.",
  },
  disconnect: {
    action: "disconnect",
    label: "Disconnect",
    confirmLabel: "Confirm disconnect",
    pendingLabel: "Disconnecting…",
    rowVariant: "destructive-outline",
    dialogVariant: "destructive-outline",
    title: "Disconnect this n8n instance?",
    description:
      "Disconnecting revokes the instance's hook token and stops accepting failures from it. The instance stays listed with status disconnected.",
  },
};

export function instanceActionCopy(action: InstanceAction): InstanceActionCopy {
  return ACTION_COPY[action];
}

export function instanceFeedbackTitle(
  action: InstanceAction,
  kind: "success" | "error",
): string {
  if (kind === "error") return `${ACTION_COPY[action].label} failed`;
  return action === "rotate" ? "Key rotated" : "Instance disconnected";
}

export function isValidBaseUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.hostname !== ""
    );
  } catch {
    return false;
  }
}

/** Client-side onboarding checks; the server still probes the real key. */
export function validateOnboardingForm(input: {
  label: string;
  baseUrl: string;
  apiKey: string;
}): OnboardingValidation {
  const label = input.label.trim();
  const baseUrl = input.baseUrl.trim();
  const apiKey = input.apiKey.trim();
  const errors: OnboardingFieldErrors = {};
  if (label === "") errors.label = "Enter an instance label.";
  if (baseUrl === "") {
    errors.baseUrl = "Enter the n8n base URL.";
  } else if (!isValidBaseUrl(baseUrl)) {
    errors.baseUrl = "Enter a valid http(s) base URL, such as https://n8n.example.com.";
  }
  if (apiKey === "") errors.apiKey = "Enter the n8n API key.";
  if (
    errors.label !== undefined ||
    errors.baseUrl !== undefined ||
    errors.apiKey !== undefined
  ) {
    return { ok: false, errors };
  }
  return { ok: true, input: { label, baseUrl, apiKey } };
}

export function instanceCountLabel(count: number): string {
  return `${count} ${count === 1 ? "instance" : "instances"}`;
}
