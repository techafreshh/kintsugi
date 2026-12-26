"use client";

import type React from "react";
import { useEffect, useRef, useState } from "react";
import {
  Button,
  ButtonLink,
  Callout,
  Icon,
  Spinner,
} from "@/components/techa/reui/kit";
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
    <section className="bg-muted/30 border-border flex min-w-0 flex-col gap-3 rounded-lg border p-3">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex items-center gap-2">
          <Icon name="PlayIcon" size={16} className="text-muted-foreground" />
          <h3 className="text-sm font-medium">Send a test failure</h3>
        </div>
        <p className="text-muted-foreground text-pretty text-xs">
          Creates one synthetic failure for this instance through the
          authenticated API so you can confirm the intake path end to end.
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <Button
          variant="outline"
          size="sm"
          className="w-full sm:w-auto"
          disabled={sending || disabled}
          aria-busy={sending || undefined}
          onClick={() => {
            void handleSendTestFailure();
          }}
        >
          {sending ? <Spinner className="size-3.5" /> : null}
          Send test failure
        </Button>
        <span aria-live="polite" className="text-muted-foreground text-xs">
          {sending ? "Sending test failure…" : ""}
        </span>
      </div>
      {testState.status === "success" ? (
        <Callout variant="success" title="Test failure sent">
          <p className="text-pretty break-words">
            The API returned failure id{" "}
            <code translate="no" className="font-mono text-xs break-all">
              {testState.failureId}
            </code>
            {testState.created
              ? "."
              : " (an existing test failure was reused)."}
          </p>
          <ButtonLink
            href={failureDetailPath(testState.failureId)}
            variant="outline"
            size="sm"
            className="w-fit"
          >
            View failure
          </ButtonLink>
        </Callout>
      ) : null}
      {testState.status === "error" ? (
        <Callout variant="error" title="Test failure failed">
          <p className="text-pretty break-words">{testState.message}</p>
        </Callout>
      ) : null}
    </section>
  );
}
