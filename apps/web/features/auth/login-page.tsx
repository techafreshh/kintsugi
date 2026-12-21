"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type React from "react";
import { useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { postLogin } from "./client";
import { setSessionHint } from "./session-hint";
import type { LoginInput } from "./types";

interface FieldErrors {
  email?: string;
  password?: string;
}

/**
 * `/login` feature screen: same-origin credential form for the v2 API that
 * sets the readable session hint and lands the operator on `/app`.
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
    <div className="flex min-h-dvh w-full min-w-0 items-center justify-center px-4 py-10">
      <main className="flex w-full min-w-0 max-w-sm flex-col gap-5">
        <header className="flex min-w-0 flex-col gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span
              aria-hidden="true"
              className="inline-block size-2.5 rounded-[2px] border border-border bg-secondary"
            />
            <span className="text-sm font-semibold tracking-tight text-foreground">
              Kintsugi
            </span>
            <Badge variant="outline" size="sm" className="font-mono">
              v2
            </Badge>
          </div>
          <h1 className="text-balance text-2xl font-semibold tracking-tight text-foreground">
            Sign in
          </h1>
          <p className="text-pretty text-sm text-muted-foreground">
            Access the repair inbox for your connected n8n instances.
          </p>
        </header>

        <Card className="min-w-0">
          <CardHeader>
            <CardTitle render={<h2 />} className="text-lg">
              Operator account
            </CardTitle>
            <CardDescription className="text-pretty">
              Use your workspace credentials. Sessions expire after seven days.
            </CardDescription>
          </CardHeader>
          <CardPanel className="pt-0">
            <form
              noValidate
              onSubmit={handleSubmit}
              aria-busy={submitting}
              className="flex min-w-0 flex-col gap-4"
            >
              {submitError !== null ? (
                <Alert variant="error">
                  <AlertTitle>Sign-in failed</AlertTitle>
                  <AlertDescription>
                    <p className="text-pretty">{submitError}</p>
                  </AlertDescription>
                </Alert>
              ) : null}

              <div className="flex min-w-0 flex-col gap-1.5">
                <label
                  htmlFor="login-email"
                  className="text-xs font-medium text-foreground"
                >
                  Email
                </label>
                <Input
                  ref={emailRef}
                  id="login-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  spellCheck={false}
                  value={email}
                  onChange={(event) => updateEmail(event.target.value)}
                  disabled={submitting}
                  aria-invalid={fieldErrors.email !== undefined || undefined}
                  aria-describedby={
                    fieldErrors.email !== undefined ? "login-email-error" : undefined
                  }
                />
                {fieldErrors.email !== undefined ? (
                  <p
                    id="login-email-error"
                    role="alert"
                    className="text-pretty text-xs text-destructive-foreground"
                  >
                    {fieldErrors.email}
                  </p>
                ) : null}
              </div>

              <div className="flex min-w-0 flex-col gap-1.5">
                <label
                  htmlFor="login-password"
                  className="text-xs font-medium text-foreground"
                >
                  Password
                </label>
                <Input
                  ref={passwordRef}
                  id="login-password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => updatePassword(event.target.value)}
                  disabled={submitting}
                  aria-invalid={fieldErrors.password !== undefined || undefined}
                  aria-describedby={
                    fieldErrors.password !== undefined
                      ? "login-password-error"
                      : undefined
                  }
                />
                {fieldErrors.password !== undefined ? (
                  <p
                    id="login-password-error"
                    role="alert"
                    className="text-pretty text-xs text-destructive-foreground"
                  >
                    {fieldErrors.password}
                  </p>
                ) : null}
              </div>

              <div className="flex min-w-0 flex-col gap-1.5">
                <label
                  htmlFor="login-tenant-slug"
                  className="text-xs font-medium text-foreground"
                >
                  Workspace slug{" "}
                  <span className="font-normal text-muted-foreground">
                    (optional)
                  </span>
                </label>
                <Input
                  id="login-tenant-slug"
                  name="tenant_slug"
                  type="text"
                  autoComplete="organization"
                  spellCheck={false}
                  value={tenantSlug}
                  onChange={(event) => setTenantSlug(event.target.value)}
                  disabled={submitting}
                  aria-describedby="login-tenant-slug-hint"
                />
                <p
                  id="login-tenant-slug-hint"
                  className="text-pretty text-xs text-muted-foreground"
                >
                  Leave blank unless your account belongs to multiple
                  workspaces.
                </p>
              </div>

              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Button
                  type="submit"
                  className="w-full sm:w-auto"
                  loading={submitting}
                  disabled={submitting}
                >
                  Sign in
                </Button>
                <span
                  aria-live="polite"
                  className="text-xs text-muted-foreground"
                >
                  {submitting
                    ? "Signing in…"
                    : "Credentials stay in an HttpOnly session cookie."}
                </span>
              </div>
            </form>
          </CardPanel>
        </Card>

        <p className="text-pretty text-sm text-muted-foreground">
          New to Kintsugi?{" "}
          <Link
            href="/signup"
            className="font-medium text-foreground underline underline-offset-4"
          >
            Create a workspace
          </Link>
        </p>

        <p className="text-pretty text-xs text-muted-foreground">
          Every automated repair decision is recorded in the tenant audit
          trail.
        </p>
      </main>
    </div>
  );
}
