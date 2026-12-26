"use client";

/**
 * authentication-7 — adapted for Kintsugi (source: @techa/app-ui Authentication7).
 * Techa account-creation form, adapted to Kintsugi workspace signup fields
 * and validation error slots.
 */
import Link from "next/link";
import type React from "react";

const INPUT_CLASS =
  "h-8 w-full min-w-0 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/12 bg-white px-2.5 text-[14px]/[16px] font-[450] text-neutral-900 shadow-[0_1px_2px_-1px_rgb(0_0_0/0.12)] outline-none transition-[border-color,box-shadow,background-color] duration-[120ms] ease-[cubic-bezier(0.2,0,0,1)] placeholder:text-neutral-900/66 hover:border-neutral-900/32 focus-visible:border-[var(--rb-accent,var(--primary))] focus-visible:ring-3 focus-visible:ring-neutral-900/8 disabled:cursor-not-allowed disabled:border-neutral-900/8 disabled:text-neutral-900/40 aria-invalid:border-[var(--destructive)] dark:border-neutral-100/14 dark:bg-neutral-900 dark:text-neutral-100 dark:shadow-[0_1px_2px_-1px_rgb(0_0_0/0.36)] dark:placeholder:text-neutral-100/66 dark:hover:border-neutral-100/32 dark:focus-visible:ring-neutral-100/8 dark:disabled:border-neutral-100/8 dark:disabled:text-neutral-100/40";

const LABEL_CLASS =
  "text-[13px]/[18px] font-normal text-neutral-900/80 dark:text-neutral-100/80";

const ERROR_CLASS =
  "text-pretty text-[13px]/[18px] text-[oklch(51%_0.18_26)] dark:text-[oklch(76%_0.14_26)]";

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

export default function Authentication7({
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
    <div className="flex min-h-dvh w-full min-w-0 items-center justify-center bg-white px-4 py-10 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <main className="flex w-full max-w-[420px] min-w-0 flex-col">
        <div className="mb-2 flex min-w-0 flex-wrap items-center gap-2">
          <span
            aria-hidden="true"
            className="inline-flex size-7 items-center justify-center rounded-[8px] bg-neutral-900 text-xs font-semibold text-white dark:bg-white dark:text-neutral-950"
          >
            K
          </span>
          <span className="text-[14px]/[16px] font-[450]">Kintsugi</span>
          <span className="inline-flex h-5 items-center rounded-[var(--rb-r-xs,4px)] border border-neutral-900/12 px-1.5 font-mono text-[12px]/[16px] text-neutral-900/66 dark:border-neutral-100/14 dark:text-neutral-100/66">
            v2
          </span>
        </div>
        <h1 className="text-[20px]/[24px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
          Create your workspace
        </h1>
        <p className="mt-1 text-[14px]/[20px] text-neutral-900/66 dark:text-neutral-100/66">
          Start a tenant workspace and its first owner account.
        </p>

        <form
          onSubmit={onSubmit}
          noValidate
          aria-busy={submitting}
          className="mt-6 space-y-4"
        >
          {submitError !== null ? (
            <div
              role="alert"
              className="flex flex-col gap-1 rounded-[var(--rb-r-sm,6px)] border border-destructive/40 bg-destructive/8 px-3.5 py-3 text-[13px]/[18px] text-destructive-foreground dark:bg-destructive/12"
            >
              <p className="text-[14px]/[18px] font-[450]">
                Could not create workspace
              </p>
              <p className="text-pretty">{submitError}</p>
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            <label htmlFor="signup-workspace-name" className={LABEL_CLASS}>
              Workspace name{" "}
              <span className="font-normal text-neutral-900/66 dark:text-neutral-100/66">
                (optional)
              </span>
            </label>
            <input
              id="signup-workspace-name"
              name="tenant_name"
              type="text"
              autoComplete="organization"
              value={workspaceName}
              onChange={(event) => onWorkspaceNameChange(event.target.value)}
              disabled={submitting}
              className={INPUT_CLASS}
            />
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="signup-workspace-slug" className={LABEL_CLASS}>
              Workspace slug{" "}
              <span className="font-normal text-neutral-900/66 dark:text-neutral-100/66">
                (optional)
              </span>
            </label>
            <input
              ref={slugRef}
              id="signup-workspace-slug"
              name="tenant_slug"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={workspaceSlug}
              onChange={(event) => onWorkspaceSlugChange(event.target.value)}
              disabled={submitting}
              aria-invalid={fieldErrors.slug !== undefined || undefined}
              aria-describedby={
                fieldErrors.slug !== undefined
                  ? "signup-workspace-slug-hint signup-workspace-slug-error"
                  : "signup-workspace-slug-hint"
              }
              className={INPUT_CLASS}
            />
            <p
              id="signup-workspace-slug-hint"
              className="text-pretty text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66"
            >
              Lowercase letters, numbers, and hyphens. Leave blank to derive one
              from the workspace name.
            </p>
            {fieldErrors.slug !== undefined ? (
              <p
                id="signup-workspace-slug-error"
                role="alert"
                className={ERROR_CLASS}
              >
                {fieldErrors.slug}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="signup-email" className={LABEL_CLASS}>
              Email
            </label>
            <input
              ref={emailRef}
              id="signup-email"
              name="email"
              type="email"
              autoComplete="email"
              spellCheck={false}
              value={email}
              onChange={(event) => onEmailChange(event.target.value)}
              disabled={submitting}
              aria-invalid={fieldErrors.email !== undefined || undefined}
              aria-describedby={
                fieldErrors.email !== undefined ? "signup-email-error" : undefined
              }
              className={INPUT_CLASS}
            />
            {fieldErrors.email !== undefined ? (
              <p id="signup-email-error" role="alert" className={ERROR_CLASS}>
                {fieldErrors.email}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="signup-password" className={LABEL_CLASS}>
              Password
            </label>
            <input
              ref={passwordRef}
              id="signup-password"
              name="password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => onPasswordChange(event.target.value)}
              disabled={submitting}
              aria-invalid={fieldErrors.password !== undefined || undefined}
              aria-describedby={
                fieldErrors.password !== undefined
                  ? "signup-password-error"
                  : undefined
              }
              className={INPUT_CLASS}
            />
            {fieldErrors.password !== undefined ? (
              <p id="signup-password-error" role="alert" className={ERROR_CLASS}>
                {fieldErrors.password}
              </p>
            ) : null}
          </div>

          <button
            type="submit"
            disabled={submitting}
            aria-busy={submitting || undefined}
            className="relative inline-flex h-9 w-full shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--rb-r-sm,6px)] bg-neutral-900 px-4 text-[14px]/[16px] font-[450] text-neutral-50 transition-[background-color,opacity,scale] duration-[120ms] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))] dark:bg-neutral-100 dark:text-neutral-900"
          >
            {submitting ? (
              <span
                aria-hidden="true"
                className="inline-block size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none"
              />
            ) : null}
            Create workspace
          </button>
          <p
            aria-live="polite"
            className="text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66"
          >
            {submitting
              ? "Creating workspace…"
              : "Credentials stay in an HttpOnly session cookie."}
          </p>
        </form>

        <p className="mt-5 text-center text-[14px]/[20px] text-neutral-900/66 dark:text-neutral-100/66">
          Already have a workspace?{" "}
          <Link
            href="/login"
            className="font-[450] text-neutral-900 underline decoration-1 underline-offset-4 hover:decoration-2 dark:text-neutral-100"
          >
            Sign in
          </Link>
        </p>
      </main>
    </div>
  );
}
