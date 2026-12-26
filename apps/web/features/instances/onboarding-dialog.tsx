"use client";

import type React from "react";
import AppDialog4 from "@/components/techa/app-ui/app-dialog/AppDialog4";
import { useEffect, useRef, useState } from "react";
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
 * Two-step onboarding wizard (Teacha `AppDialog4`): validated instance form,
 * then the one-time hook credentials step. Closing the dialog discards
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

  const credentialsDescription =
    credentials === null
      ? ""
      : `${credentials.label.trim() === "" ? "Your instance" : credentials.label} is connected and ready to report failures.`;

  return (
    <AppDialog4
      open={open}
      submitting={submitting}
      serverError={serverError}
      label={label}
      baseUrl={baseUrl}
      apiKey={apiKey}
      fieldErrors={fieldErrors}
      labelRef={labelRef}
      baseUrlRef={baseUrlRef}
      apiKeyRef={apiKeyRef}
      onLabelChange={updateLabel}
      onBaseUrlChange={updateBaseUrl}
      onApiKeyChange={updateApiKey}
      onClose={() => onOpenChange(false)}
      onSubmit={handleSubmit}
      credentials={
        credentials === null ? null : (
          <OneTimeCredentials credentials={credentials} />
        )
      }
      credentialsDescription={credentialsDescription}
      onDone={() => onOpenChange(false)}
    />
  );
}
