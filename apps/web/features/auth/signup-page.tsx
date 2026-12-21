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
 * `/signup` feature screen: creates a workspace tenant and owner account
 * through the auth transport, sets the readable session hint, and lands on
 * `/app` with the issued HttpOnly session cookie.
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
            Create your workspace
          </h1>
          <p className="text-pretty text-sm text-muted-foreground">
            Start a tenant workspace and its first owner account.
          </p>
        </header>

        <Card className="min-w-0">
          <CardHeader>
            <CardTitle render={<h2 />} className="text-lg">
              New workspace
            </CardTitle>
            <CardDescription className="text-pretty">
              Each workspace is isolated with its own tenant id and audit
              trail. You become the owner.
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
                  <AlertTitle>Could not create workspace</AlertTitle>
                  <AlertDescription>
                    <p className="text-pretty">{submitError}</p>
                  </AlertDescription>
                </Alert>
              ) : null}

              <div className="flex min-w-0 flex-col gap-1.5">
                <label
                  htmlFor="signup-workspace-name"
                  className="text-xs font-medium text-foreground"
                >
                  Workspace name{" "}
                  <span className="font-normal text-muted-foreground">
                    (optional)
                  </span>
                </label>
                <Input
                  id="signup-workspace-name"
                  name="tenant_name"
                  type="text"
                  autoComplete="organization"
                  value={workspaceName}
                  onChange={(event) => setWorkspaceName(event.target.value)}
                  disabled={submitting}
                />
              </div>

              <div className="flex min-w-0 flex-col gap-1.5">
                <label
                  htmlFor="signup-workspace-slug"
                  className="text-xs font-medium text-foreground"
                >
                  Workspace slug{" "}
                  <span className="font-normal text-muted-foreground">
                    (optional)
                  </span>
                </label>
                <Input
                  ref={slugRef}
                  id="signup-workspace-slug"
                  name="tenant_slug"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={workspaceSlug}
                  onChange={(event) => updateSlug(event.target.value)}
                  disabled={submitting}
                  aria-invalid={fieldErrors.slug !== undefined || undefined}
                  aria-describedby={
                    fieldErrors.slug !== undefined
                      ? "signup-workspace-slug-hint signup-workspace-slug-error"
                      : "signup-workspace-slug-hint"
                  }
                />
                <p
                  id="signup-workspace-slug-hint"
                  className="text-pretty text-xs text-muted-foreground"
                >
                  Lowercase letters, numbers, and hyphens. Leave blank to
                  derive one from the workspace name.
                </p>
                {fieldErrors.slug !== undefined ? (
                  <p
                    id="signup-workspace-slug-error"
                    role="alert"
                    className="text-pretty text-xs text-destructive-foreground"
                  >
                    {fieldErrors.slug}
                  </p>
                ) : null}
              </div>

              <div className="flex min-w-0 flex-col gap-1.5">
                <label
                  htmlFor="signup-email"
                  className="text-xs font-medium text-foreground"
                >
                  Email
                </label>
                <Input
                  ref={emailRef}
                  id="signup-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  spellCheck={false}
                  value={email}
                  onChange={(event) => updateEmail(event.target.value)}
                  disabled={submitting}
                  aria-invalid={fieldErrors.email !== undefined || undefined}
                  aria-describedby={
                    fieldErrors.email !== undefined
                      ? "signup-email-error"
                      : undefined
                  }
                />
                {fieldErrors.email !== undefined ? (
                  <p
                    id="signup-email-error"
                    role="alert"
                    className="text-pretty text-xs text-destructive-foreground"
                  >
                    {fieldErrors.email}
                  </p>
                ) : null}
              </div>

              <div className="flex min-w-0 flex-col gap-1.5">
                <label
                  htmlFor="signup-password"
                  className="text-xs font-medium text-foreground"
                >
                  Password
                </label>
                <Input
                  ref={passwordRef}
                  id="signup-password"
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(event) => updatePassword(event.target.value)}
                  disabled={submitting}
                  aria-invalid={fieldErrors.password !== undefined || undefined}
                  aria-describedby={
                    fieldErrors.password !== undefined
                      ? "signup-password-error"
                      : undefined
                  }
                />
                {fieldErrors.password !== undefined ? (
                  <p
                    id="signup-password-error"
                    role="alert"
                    className="text-pretty text-xs text-destructive-foreground"
                  >
                    {fieldErrors.password}
                  </p>
                ) : null}
              </div>

              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Button
                  type="submit"
                  className="w-full sm:w-auto"
                  loading={submitting}
                  disabled={submitting}
                >
                  Create workspace
                </Button>
                <span
                  aria-live="polite"
                  className="text-xs text-muted-foreground"
                >
                  {submitting
                    ? "Creating workspace…"
                    : "Credentials stay in an HttpOnly session cookie."}
                </span>
              </div>
            </form>
          </CardPanel>
        </Card>

        <p className="text-pretty text-sm text-muted-foreground">
          Already have a workspace?{" "}
          <Link
            href="/login"
            className="font-medium text-foreground underline underline-offset-4"
          >
            Sign in
          </Link>
        </p>
      </main>
    </div>
  );
}
