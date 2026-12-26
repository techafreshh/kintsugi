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

export interface SignupViewProps {
  workspaceName: string;
  workspaceSlug: string;
  email: string;
  password: string;
  slugRef: React.RefObject<HTMLInputElement | null>;
  emailRef: React.RefObject<HTMLInputElement | null>;
  passwordRef: React.RefObject<HTMLInputElement | null>;
  submitting: boolean;
  submitError: string | null;
  fieldErrors: { slug?: string; email?: string; password?: string };
  onWorkspaceNameChange: (value: string) => void;
  onWorkspaceSlugChange: (value: string) => void;
  onEmailChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
}

const SIGNUP_HIGHLIGHTS = [
  "Capture n8n failures from one Error Workflow hook.",
  "Diagnose with deterministic rules, then LLM evidence.",
  "Replay-verify every patch before approval and publish.",
];

/** `/signup` screen adapted from ReUI `Auth1`: split layout with local visual panel. */
export default function AuthSignup({
  workspaceName,
  workspaceSlug,
  email,
  password,
  slugRef,
  emailRef,
  passwordRef,
  submitting,
  submitError,
  fieldErrors,
  onWorkspaceNameChange,
  onWorkspaceSlugChange,
  onEmailChange,
  onPasswordChange,
  onSubmit,
}: SignupViewProps): React.ReactElement {
  return (
    <div className="relative flex min-h-dvh w-full min-w-0 bg-background text-foreground">
      <div className="absolute top-4 right-4 z-20">
        <ThemeToggle />
      </div>

      <div className="flex min-w-0 flex-1 flex-col justify-center px-4 py-10 sm:px-8 lg:px-16">
        <main className="mx-auto flex w-full max-w-sm min-w-0 flex-col">
          <div className="bg-card ring-foreground/10 flex min-w-0 flex-col gap-5 rounded-xl p-6 shadow-sm ring-1 sm:p-8">
            <div className="flex min-w-0 flex-col items-center gap-3 text-center">
              <span className="border-border bg-background text-primary flex size-10 items-center justify-center rounded-xl border shadow-xs">
                <Icon name="LayersIcon" size={20} />
              </span>
              <div className="flex flex-col items-center gap-1">
                <div className="flex items-center gap-2">
                  <h1 className="cn-font-heading text-2xl font-semibold tracking-tight">
                    Create your workspace
                  </h1>
                  <Badge variant="outline" className="font-mono">
                    Kintsugi
                  </Badge>
                </div>
                <p className="text-muted-foreground text-sm text-balance">
                  Start a tenant workspace and its first owner account.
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
                <Callout variant="error" title="Could not create workspace">
                  <p className="text-pretty">{submitError}</p>
                </Callout>
              ) : null}

              <div className="flex min-w-0 flex-col gap-1.5">
                <Label
                  htmlFor="signup-workspace-name"
                  className="text-sm font-medium"
                >
                  Workspace name{" "}
                  <span className="text-muted-foreground font-normal">
                    (optional)
                  </span>
                </Label>
                <Input
                  id="signup-workspace-name"
                  name="tenant_name"
                  type="text"
                  autoComplete="organization"
                  value={workspaceName}
                  onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                    onWorkspaceNameChange(event.target.value)
                  }
                  disabled={submitting}
                />
              </div>

              <div className="flex min-w-0 flex-col gap-1.5">
                <Label
                  htmlFor="signup-workspace-slug"
                  className="text-sm font-medium"
                >
                  Workspace slug{" "}
                  <span className="text-muted-foreground font-normal">
                    (optional)
                  </span>
                </Label>
                <Input
                  ref={slugRef}
                  id="signup-workspace-slug"
                  name="tenant_slug"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={workspaceSlug}
                  onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                    onWorkspaceSlugChange(event.target.value)
                  }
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
                  className="text-muted-foreground text-pretty text-xs"
                >
                  Lowercase letters, numbers, and hyphens. Leave blank to derive
                  one from the workspace name.
                </p>
                {fieldErrors.slug !== undefined ? (
                  <p
                    id="signup-workspace-slug-error"
                    role="alert"
                    className="text-destructive-foreground text-pretty text-xs"
                  >
                    {fieldErrors.slug}
                  </p>
                ) : null}
              </div>

              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="signup-email" className="text-sm font-medium">
                  Email
                </Label>
                <Input
                  ref={emailRef}
                  id="signup-email"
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
                      ? "signup-email-error"
                      : undefined
                  }
                />
                {fieldErrors.email !== undefined ? (
                  <p
                    id="signup-email-error"
                    role="alert"
                    className="text-destructive-foreground text-pretty text-xs"
                  >
                    {fieldErrors.email}
                  </p>
                ) : null}
              </div>

              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="signup-password" className="text-sm font-medium">
                  Password
                </Label>
                <Input
                  ref={passwordRef}
                  id="signup-password"
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                    onPasswordChange(event.target.value)
                  }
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
                    className="text-destructive-foreground text-pretty text-xs"
                  >
                    {fieldErrors.password}
                  </p>
                ) : null}
              </div>

              <Button
                type="submit"
                className="w-full"
                disabled={submitting}
                aria-busy={submitting || undefined}
              >
                {submitting ? <Spinner className="size-3.5" /> : null}
                Create workspace
              </Button>
              <p aria-live="polite" className="text-muted-foreground text-xs">
                {submitting
                  ? "Creating workspace…"
                  : "Credentials stay in an HttpOnly session cookie."}
              </p>
            </form>
          </div>

          <p className="text-muted-foreground mt-5 text-center text-sm">
            Already have a workspace?{" "}
            <Link
              href="/login"
              className="text-foreground font-medium underline underline-offset-4"
            >
              Sign in
            </Link>
          </p>
        </main>
      </div>

      <aside className="bg-muted/30 border-border relative hidden min-w-0 flex-1 items-center justify-center overflow-hidden border-l lg:flex">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,color-mix(in_oklab,var(--primary)_10%,transparent),transparent_55%)]"
        />
        <div className="relative z-10 flex max-w-md min-w-0 flex-col gap-6 px-8">
          <div className="flex items-center gap-3">
            <span className="bg-primary text-primary-foreground flex size-11 items-center justify-center rounded-xl">
              <Icon name="LayersIcon" size={22} />
            </span>
            <div className="flex flex-col">
              <span className="cn-font-heading text-lg font-semibold tracking-tight">
                Kintsugi Cloud
              </span>
              <span className="text-muted-foreground text-xs">
                Self-repairing agent for n8n
              </span>
            </div>
          </div>
          <blockquote className="text-foreground text-xl leading-snug font-medium text-balance">
            Every break becomes a golden seam.
          </blockquote>
          <ul className="flex min-w-0 flex-col gap-3">
            {SIGNUP_HIGHLIGHTS.map((highlight) => (
              <li
                key={highlight}
                className="text-muted-foreground flex items-start gap-2.5 text-sm"
              >
                <Icon
                  name="CheckCircleIcon"
                  size={16}
                  className="text-success mt-0.5"
                />
                <span className="min-w-0 text-pretty">{highlight}</span>
              </li>
            ))}
          </ul>
          <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="outline" className="font-mono">
              Replay verified
            </Badge>
            <Badge variant="outline" className="font-mono">
              Approval gated
            </Badge>
            <Badge variant="outline" className="font-mono">
              Hash-chained audit
            </Badge>
          </div>
        </div>
      </aside>
    </div>
  );
}
