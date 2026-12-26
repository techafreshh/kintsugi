"use client";

import Link from "next/link";
import type React from "react";
import { forwardRef, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { HugeiconsIcon as TechaHugeiconsIcon } from "@/components/techa/app-ui/shared/HugeiconsIcon.js";

export const TeIcon = TechaHugeiconsIcon as unknown as React.ComponentType<{
  icon: unknown;
  size?: number;
  strokeWidth?: number;
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

/**
 * Kintsugi's shared Techa-style primitives. Every class string is lifted from
 * the vendored `@techa/app-ui` components (compact neutral surfaces, 14px/450
 * labels, `--rb-*` token fallbacks) so the adapted screens share one visual
 * system without mixing another component library.
 */

const FOCUS =
  "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))]";

export const SURFACE_CARD =
  "relative flex min-w-0 flex-col overflow-hidden rounded-[var(--rb-r-lg,10px)] border border-neutral-900/10 bg-white text-neutral-900 dark:border-neutral-100/14 dark:bg-neutral-900 dark:text-neutral-100";

export const MUTED_TEXT = "text-neutral-900/66 dark:text-neutral-100/66";

export const FIELD_LABEL =
  "text-[13px]/[18px] font-normal text-neutral-900/80 dark:text-neutral-100/80";

export function buttonClass(
  variant: "primary" | "outline" | "ghost" | "danger" = "primary",
  size: "sm" | "md" = "md",
  className?: string,
): string {
  const base = cn(
    "relative inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap select-none transition-[color,background-color,border-color,box-shadow,opacity,scale] duration-[120ms] ease-[cubic-bezier(0.2,0,0,1)] active:scale-[0.98] active:duration-[60ms] motion-reduce:active:scale-100 disabled:cursor-not-allowed disabled:opacity-40 aria-busy:cursor-progress",
    FOCUS,
    size === "sm"
      ? "h-8 rounded-[var(--rb-r-sm,6px)] px-3 text-[14px]/[16px] font-[450]"
      : "h-9 rounded-[var(--rb-r-sm,6px)] px-4 text-[14px]/[16px] font-[450]",
  );
  const variants: Record<typeof variant, string> = {
    primary:
      "bg-neutral-900 text-neutral-50 hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200",
    outline:
      "border border-neutral-900/12 bg-transparent text-neutral-900 hover:bg-neutral-900/5 dark:border-neutral-100/14 dark:text-neutral-100 dark:hover:bg-neutral-100/5",
    ghost:
      "bg-transparent text-neutral-900/80 hover:bg-neutral-900/5 hover:text-neutral-900 dark:text-neutral-100/80 dark:hover:bg-neutral-100/5 dark:hover:text-neutral-100",
    danger:
      "bg-[var(--destructive)] text-white hover:opacity-90",
  };
  return cn(base, variants[variant], className);
}

export function TButton({
  variant = "primary",
  size = "md",
  loading = false,
  className,
  children,
  disabled,
  type = "button",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "outline" | "ghost" | "danger";
  size?: "sm" | "md";
  loading?: boolean;
}): React.ReactElement {
  return (
    <button
      type={type}
      className={buttonClass(variant, size, className)}
      disabled={disabled === true || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? (
        <span
          aria-hidden="true"
          className="inline-block size-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none"
        />
      ) : null}
      {children}
    </button>
  );
}

export function TButtonLink({
  variant = "outline",
  size = "md",
  className,
  children,
  href,
  ...props
}: React.ComponentProps<typeof Link> & {
  variant?: "primary" | "outline" | "ghost" | "danger";
  size?: "sm" | "md";
}): React.ReactElement {
  return (
    <Link href={href} className={buttonClass(variant, size, className)} {...props}>
      {children}
    </Link>
  );
}

export function TCard({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>): React.ReactElement {
  return (
    <div data-slot="card" className={cn(SURFACE_CARD, className)} {...props}>
      {children}
    </div>
  );
}

export function TCardHeader({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>): React.ReactElement {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function TCardBody({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>): React.ReactElement {
  return (
    <div className={cn("min-w-0 px-4 py-3.5", className)} {...props}>
      {children}
    </div>
  );
}

export function TCardTitle({
  className,
  children,
  as: Tag = "h2",
  ...props
}: React.HTMLAttributes<HTMLHeadingElement> & {
  as?: "h1" | "h2" | "h3";
}): React.ReactElement {
  return (
    <Tag
      className={cn(
        "min-w-0 text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100",
        className,
      )}
      {...props}
    >
      {children}
    </Tag>
  );
}

export function TPageTitle({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLHeadingElement>): React.ReactElement {
  return (
    <h1
      className={cn(
        "text-balance text-[24px]/[30px] font-[450] tracking-[-0.02em] text-neutral-900 dark:text-neutral-100 sm:text-[28px]/[34px]",
        className,
      )}
      {...props}
    >
      {children}
    </h1>
  );
}

export function TDescription({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement>): React.ReactElement {
  return (
    <p
      className={cn("text-pretty text-[13px]/[18px] font-normal", MUTED_TEXT, className)}
      {...props}
    >
      {children}
    </p>
  );
}

export function toTBadgeVariant(variant: string | undefined): TBadgeVariant {
  switch (variant) {
    case "default":
      return "neutral";
    case "destructive":
      return "error";
    case "neutral":
    case "outline":
    case "secondary":
    case "success":
    case "warning":
    case "error":
    case "info":
      return variant;
    default:
      return "outline";
  }
}

export type TBadgeVariant =
  | "neutral"
  | "outline"
  | "secondary"
  | "success"
  | "warning"
  | "error"
  | "info";

const BADGE_VARIANTS: Record<TBadgeVariant, string> = {
  neutral:
    "bg-neutral-900/9 text-neutral-900 dark:bg-neutral-100/9 dark:text-neutral-100",
  outline:
    "border border-neutral-900/12 text-neutral-900/80 dark:border-neutral-100/14 dark:text-neutral-100/80",
  secondary:
    "bg-neutral-900/5 text-neutral-900/66 dark:bg-neutral-100/5 dark:text-neutral-100/66",
  success:
    "bg-success/12 text-success-foreground dark:bg-success/16",
  warning:
    "bg-warning/12 text-warning-foreground dark:bg-warning/16",
  error:
    "bg-destructive/12 text-destructive-foreground dark:bg-destructive/16",
  info: "bg-info/12 text-info-foreground dark:bg-info/16",
};

export function TBadge({
  variant = "neutral",
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  variant?: TBadgeVariant;
}): React.ReactElement {
  return (
    <span
      data-slot="badge"
      className={cn(
        "inline-flex h-5 min-w-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden whitespace-nowrap rounded-[var(--rb-r-xs,4px)] px-1.5 text-[12px]/[16px] font-[450] tabular-nums",
        BADGE_VARIANTS[variant],
        className,
      )}
      {...props}
    >
      {children}
    </span>
  );
}

const ALERT_VARIANTS = {
  error:
    "border-destructive/40 bg-destructive/8 text-destructive-foreground dark:bg-destructive/12",
  success:
    "border-success/40 bg-success/8 text-success-foreground dark:bg-success/12",
  warning:
    "border-warning/40 bg-warning/8 text-warning-foreground dark:bg-warning/12",
  info: "border-info/40 bg-info/8 text-info-foreground dark:bg-info/12",
} as const;

export function TAlert({
  variant = "info",
  title,
  children,
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  variant?: keyof typeof ALERT_VARIANTS;
  title?: React.ReactNode;
}): React.ReactElement {
  return (
    <div
      role={variant === "error" ? "alert" : "status"}
      className={cn(
        "flex min-w-0 flex-col gap-1 rounded-[var(--rb-r-sm,6px)] border px-3.5 py-3 text-[13px]/[18px]",
        ALERT_VARIANTS[variant],
        className,
      )}
      {...props}
    >
      {title !== undefined ? (
        <p className="text-[14px]/[18px] font-[450]">{title}</p>
      ) : null}
      {children}
    </div>
  );
}

export const TInput = forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(function TInput({ className, ...props }, ref): React.ReactElement {
  return (
    <input
      ref={ref}
      className={cn(
        "h-8 w-full min-w-0 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/12 bg-white px-2.5 text-[14px]/[16px] font-[450] text-neutral-900 shadow-[0_1px_2px_-1px_rgb(0_0_0/0.12)] outline-none transition-[border-color,box-shadow,background-color] duration-[120ms] ease-[cubic-bezier(0.2,0,0,1)] placeholder:text-neutral-900/66 hover:border-neutral-900/32 focus-visible:border-[var(--rb-accent,var(--primary))] focus-visible:ring-3 focus-visible:ring-neutral-900/8 disabled:cursor-not-allowed disabled:border-neutral-900/8 disabled:text-neutral-900/40 aria-invalid:border-[var(--destructive)] dark:border-neutral-100/14 dark:bg-neutral-900 dark:text-neutral-100 dark:shadow-[0_1px_2px_-1px_rgb(0_0_0/0.36)] dark:placeholder:text-neutral-100/66 dark:hover:border-neutral-100/32 dark:focus-visible:border-[var(--rb-accent,var(--primary))] dark:focus-visible:ring-neutral-100/8 dark:disabled:border-neutral-100/8 dark:disabled:text-neutral-100/40",
        className,
      )}
      {...props}
    />
  );
});

export const TTextarea = forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(function TTextarea({ className, ...props }, ref): React.ReactElement {
  return (
    <textarea
      ref={ref}
      className={cn(
        "w-full min-w-0 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/12 bg-white px-2.5 py-2 text-[13px]/[19px] font-normal text-neutral-900 outline-none transition-[border-color,box-shadow] duration-[120ms] placeholder:text-neutral-900/66 focus-visible:border-[var(--rb-accent,var(--primary))] focus-visible:ring-3 focus-visible:ring-neutral-900/8 dark:border-neutral-100/14 dark:bg-neutral-900 dark:text-neutral-100 dark:placeholder:text-neutral-100/66 dark:focus-visible:ring-neutral-100/8",
        className,
      )}
      {...props}
    />
  );
});

export const TSelect = forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(function TSelect({ className, children, ...props }, ref): React.ReactElement {
  return (
    <span className="relative flex min-w-0 items-center">
      <select
        ref={ref}
        className={cn(
          "h-8 w-full min-w-0 cursor-pointer appearance-none rounded-[var(--rb-r-sm,6px)] border border-neutral-900/12 bg-white pl-2.5 pr-8 text-[14px]/[16px] font-[450] text-neutral-900 shadow-[0_1px_2px_-1px_rgb(0_0_0/0.12)] outline-none transition-[border-color,box-shadow] duration-[120ms] hover:border-neutral-900/32 focus-visible:border-[var(--rb-accent,var(--primary))] focus-visible:ring-3 focus-visible:ring-neutral-900/8 disabled:cursor-not-allowed disabled:opacity-40 dark:border-neutral-100/14 dark:bg-neutral-900 dark:text-neutral-100 dark:hover:border-neutral-100/32 dark:focus-visible:ring-neutral-100/8",
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        fill="none"
        className="pointer-events-none absolute right-2 size-3.5 text-neutral-900/66 dark:text-neutral-100/66"
      >
        <path
          d="M4 6l4 4 4-4"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
});

export function TSkeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>): React.ReactElement {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "animate-pulse rounded-[var(--rb-r-sm,6px)] bg-neutral-900/8 dark:bg-neutral-100/8 motion-reduce:animate-none",
        className,
      )}
      {...props}
    />
  );
}

export function TTable({ className, children, ...props }: React.TableHTMLAttributes<HTMLTableElement>): React.ReactElement {
  return (
    <div className="min-w-0 overflow-x-auto">
      <table
        className={cn(
          "w-full border-separate border-spacing-0 text-left text-[14px]/[20px] text-neutral-900 dark:text-neutral-100",
          className,
        )}
        {...props}
      >
        {children}
      </table>
    </div>
  );
}

export function TTh({ className, children, ...props }: React.ThHTMLAttributes<HTMLTableCellElement>): React.ReactElement {
  return (
    <th
      scope="col"
      className={cn(
        "sticky top-0 h-8 border-b border-neutral-900/8 bg-white px-3 text-left align-middle text-[12px]/[16px] font-normal whitespace-nowrap text-neutral-900/66 first:ps-4 last:pe-4 dark:border-neutral-100/8 dark:bg-neutral-900 dark:text-neutral-100/66",
        className,
      )}
      {...props}
    >
      {children}
    </th>
  );
}

export function TTd({ className, children, ...props }: React.TdHTMLAttributes<HTMLTableCellElement>): React.ReactElement {
  return (
    <td
      className={cn(
        "border-b border-neutral-900/8 px-3 py-2.5 align-middle text-[14px]/[20px] text-neutral-900 last:border-b-0 first:ps-4 last:pe-4 dark:border-neutral-100/8 dark:text-neutral-100",
        className,
      )}
      {...props}
    >
      {children}
    </td>
  );
}

export function TDialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: React.ReactNode;
  children?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}): React.ReactElement | null {
  const [mounted, setMounted] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    requestAnimationFrame(() => panelRef.current?.focus({ preventScroll: true }));
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  if (!mounted || !open) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Close dialog"
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 cursor-pointer bg-neutral-900/25 backdrop-blur-[2px] dark:bg-neutral-950/60"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={cn(
          "relative z-10 flex max-h-[calc(100dvh-2rem)] w-full max-w-lg min-w-0 flex-col overflow-hidden rounded-[var(--rb-r-lg,10px)] border border-neutral-900/10 bg-neutral-50 text-neutral-900 shadow-[0_12px_24px_-12px_rgb(0_0_0/0.2)] outline-none dark:border-neutral-100/14 dark:bg-neutral-900 dark:text-neutral-100 dark:shadow-[0_12px_24px_-12px_rgb(0_0_0/0.6)]",
          className,
        )}
      >
        <div className="flex min-w-0 flex-col gap-1.5 px-4 pt-4 pb-3">
          <h2 className="text-[16px]/[20px] font-[450] tracking-[-0.015em]">
            {title}
          </h2>
          {description !== undefined ? (
            <div className="text-[13px]/[18px] text-neutral-900/80 dark:text-neutral-100/80">
              {description}
            </div>
          ) : null}
        </div>
        {children !== undefined ? (
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-3">{children}</div>
        ) : null}
        {footer !== undefined ? (
          <div className="flex min-h-11 flex-wrap items-center justify-end gap-2 border-t border-neutral-900/8 px-4 py-2 dark:border-neutral-100/8">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

export function TSection({
  label,
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLElement> & { label?: string }): React.ReactElement {
  return (
    <section aria-label={label} className={cn("min-w-0", className)} {...props}>
      {children}
    </section>
  );
}
