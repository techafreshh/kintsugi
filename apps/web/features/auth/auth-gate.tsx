"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type React from "react";
import { useEffect } from "react";
import EmptyState4 from "@/components/techa/app-ui/empty-state/EmptyState4";
import {
  TAlert,
  TButton,
  TCard,
  TSkeleton,
  buttonClass,
} from "@/components/techa/kit";
import { useAuth } from "./auth-context";

function AuthLoadingState(): React.ReactElement {
  return (
    <TCard className="min-w-0">
      <div className="flex min-w-0 flex-col gap-2 p-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 className="text-[20px]/[24px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            Loading workspace
          </h1>
          <span className="font-mono text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
            Loading…
          </span>
        </div>
        <p className="text-pretty text-[14px]/[20px] text-neutral-900/66 dark:text-neutral-100/66">
          Checking your session and loading tenant context.
        </p>
        <div className="mt-2 flex min-w-0 flex-col gap-2">
          <TSkeleton className="h-4 w-full" />
          <TSkeleton className="h-4 w-5/6" />
          <TSkeleton className="h-4 w-2/3" />
        </div>
      </div>
    </TCard>
  );
}

/**
 * Gates authenticated route content. Loading shows the Techa skeleton;
 * expired sessions render the inline `Session expired` error state; other
 * failures render the Techa error surface with Retry; signed-out visitors redirect.
 */
export function AuthGate({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  const { status, error, refresh } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (status === "anonymous") {
      router.replace("/login");
    }
  }, [status, router]);

  if (status === "authenticated") return <>{children}</>;
  if (status === "loading" || status === "anonymous") {
    return <AuthLoadingState />;
  }
  if (status === "expired") {
    return (
      <TAlert variant="error" title="Session expired">
        <p className="text-pretty">
          Your session is no longer valid. Sign in again to continue.
        </p>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Link href="/login" className={buttonClass("outline", "sm")}>
            Sign in
          </Link>
        </div>
      </TAlert>
    );
  }
  return (
    <EmptyState4
      title="Unable to load session"
      description={
        <p className="text-pretty">
          {error ?? "The session check failed. Try again."}
        </p>
      }
      action={
        <TButton variant="outline" size="sm" onClick={() => void refresh()}>
          Retry
        </TButton>
      }
    />
  );
}
