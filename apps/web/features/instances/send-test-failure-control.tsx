"use client";

import Link from "next/link";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import { TAlert, TButton } from "@/components/techa/kit";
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
    <section className="flex min-w-0 flex-col gap-2 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 bg-neutral-900/2 p-3 dark:border-neutral-100/8 dark:bg-neutral-100/2">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="text-[13px]/[18px] font-[450] text-neutral-900 dark:text-neutral-100">
          Send a test failure
        </h3>
        <p className="text-pretty text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
          Creates one synthetic failure for this instance through the
          authenticated API so you can confirm the intake path end to end.
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <TButton
          variant="outline"
          size="sm"
          className="w-full sm:w-auto"
          loading={sending}
          disabled={sending || disabled}
          onClick={() => {
            void handleSendTestFailure();
          }}
        >
          Send test failure
        </TButton>
        <span
          aria-live="polite"
          className="text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66"
        >
          {sending ? "Sending test failure…" : ""}
        </span>
      </div>
      {testState.status === "success" ? (
        <TAlert variant="success" title="Test failure sent">
          <p className="text-pretty break-words">
            The API returned failure id{" "}
            <code
              translate="no"
              className="font-mono text-[12px]/[16px] break-all text-neutral-900 dark:text-neutral-100"
            >
              {testState.failureId}
            </code>
            {testState.created
              ? "."
              : " (an existing test failure was reused)."}
          </p>
          <Link
            href={failureDetailPath(testState.failureId)}
            className="w-fit rounded-[var(--rb-r-sm,6px)] text-[12px]/[16px] font-[450] text-neutral-900 underline decoration-1 underline-offset-4 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))] dark:text-neutral-100"
          >
            View failure
          </Link>
        </TAlert>
      ) : null}
      {testState.status === "error" ? (
        <TAlert variant="error" title="Test failure failed">
          <p className="text-pretty break-words">{testState.message}</p>
        </TAlert>
      ) : null}
    </section>
  );
}
