"use client";

/**
 * app-dialog-4 — adapted for Kintsugi (source: @techa/app-ui AppDialog4).
 * Techa two-step dialog: the instance onboarding form (label/base URL/API
 * key with inline errors) and the connected success step with credentials.
 */
import type React from "react";
import { TAlert, TButton, TDialog, TInput } from "@/components/techa/kit";

export interface AppDialog4FieldErrors {
  label?: string;
  baseUrl?: string;
  apiKey?: string;
}

export default function AppDialog4({
  open,
  submitting,
  serverError,
  label,
  baseUrl,
  apiKey,
  fieldErrors,
  labelRef,
  baseUrlRef,
  apiKeyRef,
  onLabelChange,
  onBaseUrlChange,
  onApiKeyChange,
  onClose,
  onSubmit,
  credentials,
  credentialsDescription,
  onDone,
}: {
  open: boolean;
  submitting: boolean;
  serverError: string | null;
  label: string;
  baseUrl: string;
  apiKey: string;
  fieldErrors: AppDialog4FieldErrors;
  labelRef: React.RefObject<HTMLInputElement | null>;
  baseUrlRef: React.RefObject<HTMLInputElement | null>;
  apiKeyRef: React.RefObject<HTMLInputElement | null>;
  onLabelChange: (value: string) => void;
  onBaseUrlChange: (value: string) => void;
  onApiKeyChange: (value: string) => void;
  onClose: () => void;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  credentials: React.ReactNode | null;
  credentialsDescription: string;
  onDone: () => void;
}): React.ReactElement | null {
  const connected = credentials !== null;

  return (
    <TDialog
      open={open}
      onClose={() => {
        if (!submitting) onClose();
      }}
      title={connected ? "Instance connected" : "Connect an n8n instance"}
      description={
        connected
          ? credentialsDescription
          : "Enter the instance label, base URL, and an n8n API key. The server probes the instance and records its health; the key is encrypted before storage."
      }
      footer={
        connected ? (
          <TButton className="w-full sm:w-auto" onClick={onDone}>
            Done
          </TButton>
        ) : (
          <>
            <TButton
              variant="outline"
              className="w-full sm:w-auto"
              disabled={submitting}
              onClick={onClose}
            >
              Cancel
            </TButton>
            <TButton
              type="submit"
              form="instance-onboarding-form"
              className="w-full sm:w-auto"
              loading={submitting}
              disabled={submitting}
            >
              Connect instance
            </TButton>
            <span
              aria-live="polite"
              className="self-center text-[12px]/[16px] text-neutral-900/66 sm:order-first sm:mr-auto dark:text-neutral-100/66"
            >
              {submitting ? "Connecting…" : ""}
            </span>
          </>
        )
      }
    >
      {!connected ? (
        <form
          id="instance-onboarding-form"
          noValidate
          onSubmit={onSubmit}
          aria-busy={submitting}
          className="flex min-w-0 flex-col gap-4"
        >
          {serverError !== null ? (
            <TAlert variant="error" title="Could not connect instance">
              <p className="text-pretty break-words">{serverError}</p>
            </TAlert>
          ) : null}

          <div className="flex min-w-0 flex-col gap-1.5">
            <label
              htmlFor="instance-label"
              className="text-[13px]/[18px] font-normal text-neutral-900/80 dark:text-neutral-100/80"
            >
              Label
            </label>
            <TInput
              ref={labelRef}
              id="instance-label"
              name="label"
              type="text"
              autoComplete="off"
              spellCheck={false}
              placeholder="e.g. Ops n8n…"
              value={label}
              onChange={(event) => onLabelChange(event.target.value)}
              disabled={submitting}
              aria-invalid={fieldErrors.label !== undefined || undefined}
              aria-describedby={
                fieldErrors.label !== undefined
                  ? "instance-label-error"
                  : undefined
              }
            />
            {fieldErrors.label !== undefined ? (
              <p
                id="instance-label-error"
                role="alert"
                className="text-pretty text-[12px]/[16px] text-destructive-foreground"
              >
                {fieldErrors.label}
              </p>
            ) : null}
          </div>

          <div className="flex min-w-0 flex-col gap-1.5">
            <label
              htmlFor="instance-base-url"
              className="text-[13px]/[18px] font-normal text-neutral-900/80 dark:text-neutral-100/80"
            >
              Base URL
            </label>
            <TInput
              ref={baseUrlRef}
              id="instance-base-url"
              name="base_url"
              type="url"
              inputMode="url"
              autoComplete="url"
              spellCheck={false}
              placeholder="https://n8n.example.com…"
              value={baseUrl}
              onChange={(event) => onBaseUrlChange(event.target.value)}
              disabled={submitting}
              aria-invalid={fieldErrors.baseUrl !== undefined || undefined}
              aria-describedby={
                fieldErrors.baseUrl !== undefined
                  ? "instance-base-url-error"
                  : undefined
              }
            />
            {fieldErrors.baseUrl !== undefined ? (
              <p
                id="instance-base-url-error"
                role="alert"
                className="text-pretty text-[12px]/[16px] text-destructive-foreground"
              >
                {fieldErrors.baseUrl}
              </p>
            ) : null}
          </div>

          <div className="flex min-w-0 flex-col gap-1.5">
            <label
              htmlFor="instance-api-key"
              className="text-[13px]/[18px] font-normal text-neutral-900/80 dark:text-neutral-100/80"
            >
              API key
            </label>
            <TInput
              ref={apiKeyRef}
              id="instance-api-key"
              name="api_key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={apiKey}
              onChange={(event) => onApiKeyChange(event.target.value)}
              disabled={submitting}
              aria-invalid={fieldErrors.apiKey !== undefined || undefined}
              aria-describedby={
                fieldErrors.apiKey !== undefined
                  ? "instance-api-key-error"
                  : "instance-api-key-hint"
              }
            />
            {fieldErrors.apiKey !== undefined ? (
              <p
                id="instance-api-key-error"
                role="alert"
                className="text-pretty text-[12px]/[16px] text-destructive-foreground"
              >
                {fieldErrors.apiKey}
              </p>
            ) : (
              <p
                id="instance-api-key-hint"
                className="text-pretty text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66"
              >
                Sent once to the server for probing and encrypted storage.
              </p>
            )}
          </div>
        </form>
      ) : (
        <div className="flex min-w-0 flex-col gap-4">{credentials}</div>
      )}
    </TDialog>
  );
}
