"use client";

import { useRouter } from "next/navigation";
import type React from "react";
import { useRef, useState } from "react";
import Authentication1 from "@/components/techa/app-ui/authentication/Authentication1";
import { postLogin } from "./client";
import { setSessionHint } from "./session-hint";
import type { LoginInput } from "./types";

interface FieldErrors {
  email?: string;
  password?: string;
}

/**
 * `/login` feature screen (Teacha `Authentication1` view): same-origin
 * credential form for the v2 API that sets the readable session hint and
 * lands the operator on `/app`.
 */
export function LoginPage(): React.ReactElement {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [tenantSlug, setTenantSlug] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  async function handleSubmit(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (submitting) return;

    const trimmedEmail = email.trim();
    const nextErrors: FieldErrors = {};
    if (trimmedEmail === "") nextErrors.email = "Enter your email address.";
    if (password === "") nextErrors.password = "Enter your password.";
    setFieldErrors(nextErrors);
    setSubmitError(null);

    if (nextErrors.email !== undefined) {
      emailRef.current?.focus();
      return;
    }
    if (nextErrors.password !== undefined) {
      passwordRef.current?.focus();
      return;
    }

    const input: LoginInput = { email: trimmedEmail, password };
    const trimmedSlug = tenantSlug.trim();
    if (trimmedSlug !== "") input.tenant_slug = trimmedSlug;

    setSubmitting(true);
    try {
      const result = await postLogin(input);
      if (!result.ok) {
        setSubmitError(result.message);
        return;
      }
      setSessionHint();
      router.replace("/app");
    } catch {
      setSubmitError("Sign-in failed unexpectedly. Try again.");
    } finally {
      setSubmitting(false);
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
    <Authentication1
      email={email}
      password={password}
      tenantSlug={tenantSlug}
      emailRef={emailRef}
      passwordRef={passwordRef}
      submitting={submitting}
      submitError={submitError}
      fieldErrors={fieldErrors}
      onEmailChange={updateEmail}
      onPasswordChange={updatePassword}
      onTenantSlugChange={setTenantSlug}
      onSubmit={handleSubmit}
    />
  );
}
