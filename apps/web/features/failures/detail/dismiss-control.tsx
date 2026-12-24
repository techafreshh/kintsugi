"use client";

import type React from "react";
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { dismissFailure } from "./client";
import { dismissDisabledReason } from "./dismiss-actions";
import type { FailureDetail } from "./types";

export interface FailureDismissControlProps {
  failureId: string;
  status: string;
  preview: boolean;
  onDismissed?: (detail: FailureDetail) => void;
}

interface DismissFeedback {
  variant: "success" | "error";
  title: string;
  message: string;
}

/** Dismisses one failure through the idempotent API and reports feedback. */
export function FailureDismissControl({
  failureId,
  status,
  preview,
  onDismissed,
}: FailureDismissControlProps): React.ReactElement {
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<DismissFeedback | null>(null);
  const disabledReason = dismissDisabledReason(status, preview);

  async function handleDismiss(): Promise<void> {
    if (disabledReason !== null || pending) return;
    setPending(true);
    setFeedback(null);
    const result = await dismissFailure(failureId);
    setPending(false);
    if (!result.ok) {
      setFeedback({
        variant: "error",
        title: "Dismiss failed",
        message: result.message,
      });
      return;
    }
    setFeedback({
      variant: "success",
      title: "Failure dismissed",
      message:
        "This failure is now dismissed. Nothing was written to the connected n8n instance.",
    });
    onDismissed?.(result.detail);
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          loading={pending}
          disabled={disabledReason !== null || pending}
          onClick={() => void handleDismiss()}
        >
          {pending ? "Dismissing…" : "Dismiss"}
        </Button>
        {disabledReason !== null ? (
          <span className="text-pretty text-xs text-muted-foreground">
            {disabledReason}
          </span>
        ) : null}
      </div>
      {feedback !== null ? (
        <Alert variant={feedback.variant}>
          <AlertTitle>{feedback.title}</AlertTitle>
          <AlertDescription>{feedback.message}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
