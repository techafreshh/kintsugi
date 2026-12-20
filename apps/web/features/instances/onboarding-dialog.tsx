"use client";

import type React from "react";
import { useEffect, useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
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

/**
 * Two-step onboarding wizard: validated instance form, then the one-time hook
 * credentials step. Closing the dialog discards credentials from state so a
 * reload can never show them again.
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

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen, details) => {
        if (nextOpen) {
          onOpenChange(true);
          return;
        }
        if (submittingRef.current) {
          details.cancel();
          return;
        }
        onOpenChange(false);
      }}
    >
      <DialogContent
        showCloseButton
        closeProps={{ disabled: submitting }}
        className="min-w-0"
      >
        {credentials === null ? (
          <>
            <DialogHeader>
              <DialogTitle className="text-balance text-lg">
                Connect an n8n instance
              </DialogTitle>
              <DialogDescription className="text-pretty">
                Enter the instance label, base URL, and an n8n API key. The
                server probes the instance and records its health; the key is
                encrypted before storage.
              </DialogDescription>
            </DialogHeader>
            <form
              noValidate
              onSubmit={handleSubmit}
              aria-busy={submitting}
              className="flex min-w-0 flex-col"
            >
              <DialogPanel className="flex min-w-0 flex-col gap-4">
                {serverError !== null ? (
                  <Alert variant="error" className="min-w-0">
                    <AlertTitle>Could not connect instance</AlertTitle>
                    <AlertDescription>
                      <p className="break-words text-pretty">{serverError}</p>
                    </AlertDescription>
                  </Alert>
                ) : null}

                <div className="flex min-w-0 flex-col gap-1.5">
                  <label
                    htmlFor="instance-label"
                    className="text-xs font-medium text-foreground"
                  >
                    Label
                  </label>
                  <Input
                    ref={labelRef}
                    id="instance-label"
                    name="label"
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="e.g. Ops n8n…"
                    value={label}
                    onChange={(event) => updateLabel(event.target.value)}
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
                      className="text-pretty text-xs text-destructive-foreground"
                    >
                      {fieldErrors.label}
                    </p>
                  ) : null}
                </div>

                <div className="flex min-w-0 flex-col gap-1.5">
                  <label
                    htmlFor="instance-base-url"
                    className="text-xs font-medium text-foreground"
                  >
                    Base URL
                  </label>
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
                    onChange={(event) => updateBaseUrl(event.target.value)}
                    disabled={submitting}
                    aria-invalid={
                      fieldErrors.baseUrl !== undefined || undefined
                    }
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
                      className="text-pretty text-xs text-destructive-foreground"
                    >
                      {fieldErrors.baseUrl}
                    </p>
                  ) : null}
                </div>

                <div className="flex min-w-0 flex-col gap-1.5">
                  <label
                    htmlFor="instance-api-key"
                    className="text-xs font-medium text-foreground"
                  >
                    API key
                  </label>
                  <Input
                    ref={apiKeyRef}
                    id="instance-api-key"
                    name="api_key"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={apiKey}
                    onChange={(event) => updateApiKey(event.target.value)}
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
                      className="text-pretty text-xs text-destructive-foreground"
                    >
                      {fieldErrors.apiKey}
                    </p>
                  ) : (
                    <p
                      id="instance-api-key-hint"
                      className="text-pretty text-xs text-muted-foreground"
                    >
                      Sent once to the server for probing and encrypted
                      storage.
                    </p>
                  )}
                </div>
              </DialogPanel>
              <DialogFooter>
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
                  className="w-full sm:w-auto"
                  loading={submitting}
                  disabled={submitting}
                >
                  Connect instance
                </Button>
                <span
                  aria-live="polite"
                  className="self-center text-xs text-muted-foreground sm:order-first sm:mr-auto"
                >
                  {submitting ? "Connecting…" : ""}
                </span>
              </DialogFooter>
            </form>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="text-balance text-lg">
                Instance connected
              </DialogTitle>
              <DialogDescription className="text-pretty">
                {(credentials.label.trim() === ""
                  ? "Your instance"
                  : credentials.label) +
                  " is connected and ready to report failures."}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel className="flex min-w-0 flex-col gap-4">
              <OneTimeCredentials credentials={credentials} />
            </DialogPanel>
            <DialogFooter>
              <Button
                className="w-full sm:w-auto"
                onClick={() => onOpenChange(false)}
              >
                Done
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
