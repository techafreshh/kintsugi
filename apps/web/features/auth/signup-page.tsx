"use client";

import { useRouter } from "next/navigation";
import type React from "react";
import { useRef, useState } from "react";
import Authentication7 from "@/components/techa/app-ui/authentication/Authentication7";
import { postRegister } from "./client";
import { setSessionHint } from "./session-hint";
import type { RegisterInput } from "./types";

interface FieldErrors {
  slug?: string;
  email?: string;
  password?: string;
}

function normalizeWorkspaceSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");
}

/**
 * `/signup` feature screen (Teacha `Authentication7` view): creates a
 * workspace tenant and owner account through the auth transport, sets the
 * readable session hint, and lands on `/app` with the HttpOnly session cookie.
 */
export function SignupPage(): React.ReactElement {
  const router = useRouter();
  const [workspaceName, setWorkspaceName] = useState("");
  const [workspaceSlug, setWorkspaceSlug] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const slugRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  async function handleSubmit(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (submitting) return;

    const trimmedEmail = email.trim();
    const trimmedSlug = workspaceSlug.trim();
    const normalizedSlug =
      trimmedSlug === "" ? "" : normalizeWorkspaceSlug(trimmedSlug);
    const nextErrors: FieldErrors = {};
    if (trimmedSlug !== "" && normalizedSlug === "") {
      nextErrors.slug =
        "Use at least one letter or number in the workspace slug, or leave it blank.";
    }
    if (trimmedEmail === "") nextErrors.email = "Enter your email address.";
    if (password === "") nextErrors.password = "Enter your password.";
    setFieldErrors(nextErrors);
    setSubmitError(null);

    if (nextErrors.slug !== undefined) {
      slugRef.current?.focus();
      return;
    }
    if (nextErrors.email !== undefined) {
      emailRef.current?.focus();
      return;
    }
    if (nextErrors.password !== undefined) {
      passwordRef.current?.focus();
      return;
    }

    const input: RegisterInput = { email: trimmedEmail, password };
    const trimmedName = workspaceName.trim();
    if (trimmedName !== "") input.tenant_name = trimmedName;
    if (normalizedSlug !== "") input.tenant_slug = normalizedSlug;

    setSubmitting(true);
    try {
      const result = await postRegister(input);
      if (!result.ok) {
        setSubmitError(result.message);
        return;
      }
      setSessionHint();
      router.replace("/app");
    } catch {
      setSubmitError("Workspace creation failed unexpectedly. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  function updateSlug(value: string): void {
    setWorkspaceSlug(value);
    if (fieldErrors.slug !== undefined) {
      setFieldErrors((previous) => ({ ...previous, slug: undefined }));
    }
  }

  function updateEmail(value: string): void {
    setEmail(value);
    if (fieldErrors.email !== undefined) {
      setFieldErrors((previous) => ({ ...previous, email: undefined }));
    }
  }

  function updatePassword(value: string): void {
    setPassword(value);
    if (fieldErrors.password !== undefined) {
      setFieldErrors((previous) => ({ ...previous, password: undefined }));
    }
  }

  return (
    <Authentication7
      workspaceName={workspaceName}
      workspaceSlug={workspaceSlug}
      email={email}
      password={password}
      slugRef={slugRef}
      emailRef={emailRef}
      passwordRef={passwordRef}
      submitting={submitting}
      submitError={submitError}
      fieldErrors={fieldErrors}
      onWorkspaceNameChange={setWorkspaceName}
      onWorkspaceSlugChange={updateSlug}
      onEmailChange={updateEmail}
      onPasswordChange={updatePassword}
      onSubmit={handleSubmit}
    />
  );
}
