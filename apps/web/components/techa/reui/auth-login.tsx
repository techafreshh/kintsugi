"use client";

import Link from "next/link";
import type React from "react";
import {
  Badge,
  Button,
  Callout,
  Icon,
  Input,
  Label,
  Spinner,
} from "@/components/techa/reui/kit";
import { ThemeToggle } from "@/components/techa/reui/theme-toggle";

export interface LoginViewProps {
  email: string;
  password: string;
  tenantSlug: string;
  emailRef: React.RefObject<HTMLInputElement | null>;
  passwordRef: React.RefObject<HTMLInputElement | null>;
  submitting: boolean;
  submitError: string | null;
  fieldErrors: { email?: string; password?: string };
  onEmailChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onTenantSlugChange: (value: string) => void;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
}

/** `/login` screen adapted from ReUI `Auth4`: centered ReUI card + local brand visual. */
export default function AuthLogin({
  email,
  password,
  tenantSlug,
  emailRef,
  passwordRef,
  submitting,
  submitError,
  fieldErrors,
  onEmailChange,
  onPasswordChange,
  onTenantSlugChange,
  onSubmit,
}: LoginViewProps): React.ReactElement {
  return (
    <div className="relative flex min-h-dvh w-full min-w-0 items-center justify-center overflow-hidden bg-background px-4 py-10 text-foreground">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top,color-mix(in_oklab,var(--primary)_9%,transparent),transparent_58%)]"
      />
      <div className="absolute top-4 right-4 z-20">
        <ThemeToggle />
      </div>
      <main className="relative z-10 flex w-full max-w-sm min-w-0 flex-col">
        <div className="bg-card ring-foreground/10 flex min-w-0 flex-col gap-5 rounded-xl p-6 shadow-sm ring-1 sm:p-8">
          <div className="flex min-w-0 flex-col items-center gap-3 text-center">
            <span className="border-border bg-background text-primary flex size-10 items-center justify-center rounded-xl border shadow-xs">
              <Icon name="LayersIcon" size={20} />
            </span>
            <div className="flex flex-col items-center gap-1">
              <div className="flex items-center gap-2">
                <h1 className="cn-font-heading text-2xl font-semibold tracking-tight">
                  Sign in
                </h1>
                <Badge variant="outline" className="font-mono">
                  Kintsugi
                </Badge>
              </div>
              <p className="text-muted-foreground text-sm text-balance">
                Access the repair inbox for your connected n8n instances.
              </p>
            </div>
          </div>

          <form
            onSubmit={onSubmit}
            noValidate
            aria-busy={submitting || undefined}
            className="flex min-w-0 flex-col gap-4"
          >
            {submitError !== null ? (
              <Callout variant="error" title="Sign-in failed">
                <p className="text-pretty">{submitError}</p>
              </Callout>
            ) : null}

            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor="login-email" className="text-sm font-medium">
                Email
              </Label>
              <Input
                ref={emailRef}
                id="login-email"
                name="email"
                type="email"
                autoComplete="email"
                spellCheck={false}
                value={email}
                onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                  onEmailChange(event.target.value)
                }
                disabled={submitting}
                aria-invalid={fieldErrors.email !== undefined || undefined}
                aria-describedby={
                  fieldErrors.email !== undefined
                    ? "login-email-error"
                    : undefined
                }
              />
              {fieldErrors.email !== undefined ? (
                <p
                  id="login-email-error"
                  role="alert"
                  className="text-destructive-foreground text-pretty text-xs"
                >
                  {fieldErrors.email}
                </p>
              ) : null}
            </div>

            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor="login-password" className="text-sm font-medium">
                Password
              </Label>
              <Input
                ref={passwordRef}
                id="login-password"
                name="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                  onPasswordChange(event.target.value)
                }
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
                  className="text-destructive-foreground text-pretty text-xs"
                >
                  {fieldErrors.password}
                </p>
              ) : null}
            </div>

            <div className="flex min-w-0 flex-col gap-1.5">
              <Label
                htmlFor="login-tenant-slug"
                className="text-sm font-medium"
              >
                Workspace slug{" "}
                <span className="text-muted-foreground font-normal">
                  (optional)
                </span>
              </Label>
              <Input
                id="login-tenant-slug"
                name="tenant_slug"
                type="text"
                autoComplete="organization"
                spellCheck={false}
                value={tenantSlug}
                onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                  onTenantSlugChange(event.target.value)
                }
                disabled={submitting}
                aria-describedby="login-tenant-slug-hint"
              />
              <p
                id="login-tenant-slug-hint"
                className="text-muted-foreground text-pretty text-xs"
              >
                Leave blank unless your account belongs to multiple workspaces.
              </p>
            </div>

            <Button
              type="submit"
              className="w-full"
              disabled={submitting}
              aria-busy={submitting || undefined}
            >
              {submitting ? <Spinner className="size-3.5" /> : null}
              Sign in
            </Button>
            <p
              aria-live="polite"
              className="text-muted-foreground text-xs"
            >
              {submitting
                ? "Signing in…"
                : "Credentials stay in an HttpOnly session cookie."}
            </p>
          </form>
        </div>

        <p className="text-muted-foreground mt-5 text-center text-sm">
          New to Kintsugi?{" "}
          <Link
            href="/signup"
            className="text-foreground font-medium underline underline-offset-4"
          >
            Create a workspace
          </Link>
        </p>
        <p className="text-muted-foreground mt-2 text-center text-xs">
          Every automated repair decision is recorded in the tenant audit trail.
        </p>
      </main>
    </div>
  );
}
