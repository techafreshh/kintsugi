/**
 * View-model contracts for the instances screen (issue #107). API payloads
 * are normalized by `parse.ts` before reaching components; one-time hook
 * credentials exist only in component state.
 */
export interface InstanceItem {
  id: string;
  label: string;
  baseUrl: string;
  status: string;
  deploymentType: string | null;
  scopes: string[];
  healthStatus: string | null;
  lastCheckedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

/** One-time credentials returned only by create/rotate responses. */
export interface OneTimeCredentials {
  instanceId: string;
  label: string;
  hookUrl: string;
  webhookToken: string | null;
  webhookSecret: string;
}

export interface InstanceLastEvent {
  failureId: string;
  status: string;
  createdAt: string | null;
}

export interface LastEventEntry extends InstanceLastEvent {
  instanceId: string;
}

export type InstanceAction = "rotate" | "disconnect";

export type InstanceRowFeedbackKind = "success" | "error";

export interface InstanceRowFeedback {
  instanceId: string;
  action: InstanceAction;
  kind: InstanceRowFeedbackKind;
  message: string;
  /** New secret returned by rotate; shown once in row feedback. */
  webhookSecret: string | null;
}

export type InstanceDialogTarget =
  | { action: "rotate"; item: InstanceItem }
  | { action: "disconnect"; item: InstanceItem };

export interface OnboardingInput {
  label: string;
  baseUrl: string;
  apiKey: string;
}

export interface OnboardingFieldErrors {
  label?: string;
  baseUrl?: string;
  apiKey?: string;
}

export type OnboardingValidation =
  | { ok: true; input: OnboardingInput }
  | { ok: false; errors: OnboardingFieldErrors };

export type InstanceTransportErrorKind =
  | "network"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "bad_request"
  | "server"
  | "malformed";

export type FetchInstancesResult =
  | { ok: true; instances: InstanceItem[] }
  | { ok: false; error: InstanceTransportErrorKind; message: string };

export type CreateInstanceResult =
  | { ok: true; item: InstanceItem; credentials: OneTimeCredentials }
  | { ok: false; error: InstanceTransportErrorKind; message: string };

export type RotateKeyResult =
  | { ok: true; item: InstanceItem; webhookSecret: string }
  | { ok: false; error: InstanceTransportErrorKind; message: string };

export type DisconnectResult =
  | { ok: true; id: string; status: string }
  | { ok: false; error: InstanceTransportErrorKind; message: string };

export type SendTestFailureResult =
  | { ok: true; failureId: string; created: boolean }
  | { ok: false; error: InstanceTransportErrorKind; message: string };

export type FetchErrorWorkflowResult =
  | { ok: true; workflowJson: string }
  | { ok: false; error: InstanceTransportErrorKind; message: string };

export type FetchLastEventsResult =
  | { ok: true; events: Record<string, InstanceLastEvent> }
  | { ok: false; message: string };
