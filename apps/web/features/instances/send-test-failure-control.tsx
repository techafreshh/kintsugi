"use client";

import Link from "next/link";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { failureDetailPath } from "@/features/failures/list/paths";
import { sendTestFailure } from "./client";

type TestFailureState =
  | { status: "idle" }
  | { status: "success"; failureId: string; created: boolean }
  | { status: "error"; message: string };

export interface SendTestFailureControlProps {
  instanceId: string;
  disabled?: boolean;
}

/**
 * Sends one authenticated synthetic failure for an instance and reports the
 * resulting failure id with a link to its detail screen. Shared by onboarding
 * and every active instance row.
 */
export function SendTestFailureControl({
  instanceId,
  disabled = false,
}: SendTestFailureControlProps): React.ReactElement {
  const [sending, setSending] = useState(false);
  const [testState, setTestState] = useState<TestFailureState>({
    status: "idle",
  });
  const aliveRef = useRef(true);
  const sendingRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  async function handleSendTestFailure(): Promise<void> {
    if (sendingRef.current || disabled) return;
    sendingRef.current = true;
    setSending(true);
    setTestState({ status: "idle" });
    const result = await sendTestFailure(instanceId);
    sendingRef.current = false;
    if (!aliveRef.current) return;
    setSending(false);
    if (result.ok) {
      setTestState({
        status: "success",
        failureId: result.failureId,
        created: result.created,
      });
      return;
    }
    setTestState({ status: "error", message: result.message });
  }

  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-muted/20 p-3">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="text-xs font-medium text-foreground">
          Send a test failure
        </h3>
        <p className="text-pretty text-xs text-muted-foreground">
          Creates one synthetic failure for this instance through the
          authenticated API so you can confirm the intake path end to end.
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <Button
          variant="secondary"
          size="sm"
          className="w-full sm:w-auto"
          loading={sending}
          disabled={sending || disabled}
          onClick={() => {
            void handleSendTestFailure();
          }}
        >
          Send test failure
        </Button>
        <span aria-live="polite" className="text-xs text-muted-foreground">
          {sending ? "Sending test failure…" : ""}
        </span>
      </div>
      {testState.status === "success" ? (
        <Alert variant="success" className="min-w-0">
          <AlertTitle>Test failure sent</AlertTitle>
          <AlertDescription>
            <p className="break-words text-pretty">
              The API returned failure id{" "}
              <code
                translate="no"
                className="break-all font-mono text-xs text-foreground"
              >
                {testState.failureId}
              </code>
              {testState.created
                ? "."
                : " (an existing test failure was reused)."}
            </p>
            <Link
              href={failureDetailPath(testState.failureId)}
              className="w-fit rounded-sm text-xs text-foreground underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card"
            >
              View failure
            </Link>
          </AlertDescription>
        </Alert>
      ) : null}
      {testState.status === "error" ? (
        <Alert variant="error" className="min-w-0">
          <AlertTitle>Test failure failed</AlertTitle>
          <AlertDescription>
            <p className="break-words text-pretty">{testState.message}</p>
          </AlertDescription>
        </Alert>
      ) : null}
    </section>
  );
}
