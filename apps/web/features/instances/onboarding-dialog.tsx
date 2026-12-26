"use client";

import type React from "react";
import { useEffect, useRef, useState } from "react";
import {
  Button,
  Callout,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Spinner,
} from "@/components/techa/reui/kit";
import { validateOnboardingForm } from "./actions";
import { createInstance } from "./client";
import { OneTimeCredentials } from "./one-time-credentials";
import type {
  InstanceItem,
  OnboardingFieldErrors,
  OneTimeCredentials as OneTimeCredentialsView,
} from "./types";

export interface OnboardingDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (item: InstanceItem) => void;
}

function StepIndicator({ connected }: { connected: boolean }): React.ReactElement {
  return (
    <ol
      aria-label="Onboarding steps"
      className="text-muted-foreground flex min-w-0 items-center gap-2 text-xs"
    >
      <li
        className={
          connected ? "flex items-center gap-1.5" : "text-foreground flex items-center gap-1.5 font-medium"
        }
      >
        <span className="border-border bg-background flex size-5 items-center justify-center rounded-full border font-mono text-[10px]">
          1
        </span>
        Connect instance
      </li>
      <li aria-hidden="true" className="bg-border h-px min-w-4 flex-1" />
      <li
        className={
          connected ? "text-foreground flex items-center gap-1.5 font-medium" : "flex items-center gap-1.5"
        }
      >
        <span className="border-border bg-background flex size-5 items-center justify-center rounded-full border font-mono text-[10px]">
          2
        </span>
        Credentials
      </li>
    </ol>
  );
}

/**
 * Two-step onboarding wizard adapted from ReUI `Wizard1`: validated instance
 * form, then the one-time hook credentials step. Closing the dialog discards
 * credentials from state so a reload can never show them again.
 */
export function OnboardingDialog({
  open,
  onOpenChange,
  onCreated,
}: OnboardingDialogProps): React.ReactElement {
  const [label, setLabel] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [fieldErrors, setFieldErrors] = useState<OnboardingFieldErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [credentials, setCredentials] =
    useState<OneTimeCredentialsView | null>(null);
  const labelRef = useRef<HTMLInputElement>(null);
  const baseUrlRef = useRef<HTMLInputElement>(null);
  const apiKeyRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (open) return;
    setLabel("");
    setBaseUrl("");
    setApiKey("");
    setFieldErrors({});
    setServerError(null);
    setSubmitting(false);
    setCredentials(null);
    submittingRef.current = false;
  }, [open]);

  async function handleSubmit(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (submittingRef.current) return;
    const validation = validateOnboardingForm({ label, baseUrl, apiKey });
    setServerError(null);
    if (!validation.ok) {
      setFieldErrors(validation.errors);
      if (validation.errors.label !== undefined) {
        labelRef.current?.focus();
      } else if (validation.errors.baseUrl !== undefined) {
        baseUrlRef.current?.focus();
      } else if (validation.errors.apiKey !== undefined) {
        apiKeyRef.current?.focus();
      }
      return;
    }
    setFieldErrors({});
    submittingRef.current = true;
    setSubmitting(true);
    const result = await createInstance(validation.input);
    submittingRef.current = false;
    if (!aliveRef.current) return;
    setSubmitting(false);
    if (!result.ok) {
      setServerError(result.message);
      return;
    }
    onCreated(result.item);
    setCredentials(result.credentials);
  }

  function updateLabel(value: string): void {
    setLabel(value);
    if (fieldErrors.label !== undefined) {
      setFieldErrors((previous) => ({ ...previous, label: undefined }));
    }
  }

  function updateBaseUrl(value: string): void {
    setBaseUrl(value);
    if (fieldErrors.baseUrl !== undefined) {
      setFieldErrors((previous) => ({ ...previous, baseUrl: undefined }));
    }
  }

  function updateApiKey(value: string): void {
    setApiKey(value);
    if (fieldErrors.apiKey !== undefined) {
      setFieldErrors((previous) => ({ ...previous, apiKey: undefined }));
    }
  }

  const connected = credentials !== null;
  const credentialsDescription =
    credentials === null
      ? ""
      : `${credentials.label.trim() === "" ? "Your instance" : credentials.label} is connected and ready to report failures.`;

  return (
    <Dialog
      open={open}
      onOpenChange={(next: boolean) => {
        if (!next && submitting) return;
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {connected ? "Instance connected" : "Connect an n8n instance"}
          </DialogTitle>
          <DialogDescription>
            {connected
              ? credentialsDescription
              : "Enter the instance label, base URL, and an n8n API key. The server probes the instance and records its health; the key is encrypted before storage."}
          </DialogDescription>
        </DialogHeader>

        {!connected ? (
          <div className="flex min-w-0 flex-col gap-4">
            <StepIndicator connected={false} />
            {serverError !== null ? (
              <Callout variant="error" title="Could not connect instance">
                <p className="text-pretty break-words">{serverError}</p>
              </Callout>
            ) : null}
            <form
              id="instance-onboarding-form"
              noValidate
              onSubmit={handleSubmit}
              aria-busy={submitting || undefined}
              className="flex min-w-0 flex-col gap-4"
            >
              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="instance-label" className="text-sm font-medium">
                  Label
                </Label>
                <Input
                  ref={labelRef}
                  id="instance-label"
                  name="label"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="e.g. Ops n8n…"
                  value={label}
                  onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                    updateLabel(event.target.value)
                  }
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
                    className="text-destructive-foreground text-pretty text-xs"
                  >
                    {fieldErrors.label}
                  </p>
                ) : null}
              </div>

              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="instance-base-url" className="text-sm font-medium">
                  Base URL
                </Label>
                <Input
                  ref={baseUrlRef}
                  id="instance-base-url"
                  name="base_url"
                  type="url"
                  inputMode="url"
                  autoComplete="url"
                  spellCheck={false}
                  placeholder="https://n8n.example.com…"
                  value={baseUrl}
                  onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                    updateBaseUrl(event.target.value)
                  }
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
                    className="text-destructive-foreground text-pretty text-xs"
                  >
                    {fieldErrors.baseUrl}
                  </p>
                ) : null}
              </div>

              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="instance-api-key" className="text-sm font-medium">
                  API key
                </Label>
                <Input
                  ref={apiKeyRef}
                  id="instance-api-key"
                  name="api_key"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={apiKey}
                  onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                    updateApiKey(event.target.value)
                  }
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
                    className="text-destructive-foreground text-pretty text-xs"
                  >
                    {fieldErrors.apiKey}
                  </p>
                ) : (
                  <p
                    id="instance-api-key-hint"
                    className="text-muted-foreground text-pretty text-xs"
                  >
                    Sent once to the server for probing and encrypted storage.
                  </p>
                )}
              </div>
            </form>
          </div>
        ) : (
          <div className="flex min-w-0 flex-col gap-4">
            <StepIndicator connected />
            <OneTimeCredentials credentials={credentials} />
          </div>
        )}

        <DialogFooter>
          {connected ? (
            <Button
              className="w-full sm:w-auto"
              onClick={() => onOpenChange(false)}
            >
              Done
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                className="w-full sm:w-auto"
                disabled={submitting}
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                form="instance-onboarding-form"
                className="w-full sm:w-auto"
                disabled={submitting}
                aria-busy={submitting || undefined}
              >
                {submitting ? <Spinner className="size-3.5" /> : null}
                Connect instance
              </Button>
              <span
                aria-live="polite"
                className="text-muted-foreground self-center text-xs sm:order-first sm:mr-auto"
              >
                {submitting ? "Connecting…" : ""}
              </span>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
