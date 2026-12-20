"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type React from "react";
import { useEffect } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "./auth-context";

function AuthLoadingState(): React.ReactElement {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h1 />} className="text-xl">
            Loading workspace
          </CardTitle>
          <span className="font-mono text-xs text-muted-foreground">
            Loading…
          </span>
        </div>
        <p className="text-pretty text-sm text-muted-foreground">
          Checking your session and loading tenant context.
        </p>
      </CardHeader>
      <CardPanel className="flex min-w-0 flex-col gap-2 pt-0">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-2/3" />
      </CardPanel>
    </Card>
  );
}

/**
 * Gates authenticated route content. Loading shows the standard skeleton;
 * 401 renders the inline `Session expired` alert with a sign-in link; other
 * failures render an error alert with Retry; signed-out visitors redirect.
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
      <Alert variant="error">
        <AlertTitle>Session expired</AlertTitle>
        <AlertDescription>
          <p className="text-pretty">
            Your session is no longer valid. Sign in again to continue.
          </p>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Link
              href="/login"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Sign in
            </Link>
          </div>
        </AlertDescription>
      </Alert>
    );
  }
  return (
    <Alert variant="error">
      <AlertTitle>Unable to load session</AlertTitle>
      <AlertDescription>
        <p className="text-pretty">
          {error ?? "The session check failed. Try again."}
        </p>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void refresh()}>
            Retry
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
