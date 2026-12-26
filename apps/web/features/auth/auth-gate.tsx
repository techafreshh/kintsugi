"use client";

import { useRouter } from "next/navigation";
import type React from "react";
import { useEffect } from "react";
import {
  Button,
  ButtonLink,
  Callout,
  Card,
  CardContent,
  EmptyState,
  Skeleton,
} from "@/components/techa/reui/kit";
import { useAuth } from "./auth-context";

function AuthLoadingState(): React.ReactElement {
  return (
    <Card className="min-w-0">
      <CardContent className="flex min-w-0 flex-col gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 className="cn-font-heading text-xl font-semibold tracking-tight">
            Loading workspace
          </h1>
          <span className="text-muted-foreground font-mono text-xs">
            Loading…
          </span>
        </div>
        <p className="text-muted-foreground text-pretty text-sm">
          Checking your session and loading tenant context.
        </p>
        <div className="mt-2 flex min-w-0 flex-col gap-2">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * Gates authenticated route content. Loading shows the ReUI skeleton;
 * expired sessions render the inline `Session expired` alert; other failures
 * render the ReUI empty-state surface with Retry; signed-out visitors redirect.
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
      <Callout variant="error" title="Session expired">
        <p className="text-pretty">
          Your session is no longer valid. Sign in again to continue.
        </p>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ButtonLink href="/login" variant="outline" size="sm">
            Sign in
          </ButtonLink>
        </div>
      </Callout>
    );
  }
  return (
    <EmptyState
      title="Unable to load session"
      description={
        <p className="text-pretty">
          {error ?? "The session check failed. Try again."}
        </p>
      }
      action={
        <Button variant="outline" size="sm" onClick={() => void refresh()}>
          Retry
        </Button>
      }
    />
  );
}
