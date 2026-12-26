"use client";

/**
 * monitoring-4 — adapted for Kintsugi (source: @techa/app-ui Monitoring4).
 * Techa alert-panel actions reused for the audit chain verification card:
 * verify button, live status, valid badge, broken-event and error alerts.
 */
import type React from "react";
import { TAlert, TBadge, TButton, TCard } from "@/components/techa/kit";

export type Monitoring4VerifyState =
  | { status: "idle" }
  | { status: "verifying" }
  | { status: "valid" }
  | { status: "broken"; firstBrokenId: string }
  | { status: "error"; message: string };

export default function Monitoring4({
  state,
  onVerify,
}: {
  state: Monitoring4VerifyState;
  onVerify: () => void;
}): React.ReactElement {
  const verifying = state.status === "verifying";
  return (
    <TCard>
      <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
        <h2 className="text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
          Chain verification
        </h2>
        <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          Verification recomputes every event hash and linkage on the server;
          hashing never runs in this browser.
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-3 px-4 py-3.5">
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
          <TButton
            type="button"
            onClick={onVerify}
            loading={verifying}
            disabled={verifying}
            className="w-full sm:w-auto"
          >
            Verify chain
          </TButton>
          <p className="text-pretty text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
            {verifying
              ? "Verifying chain…"
              : "Checks the stored hash chain from the first event onward."}
          </p>
        </div>
        <div aria-live="polite" className="min-w-0">
          {state.status === "valid" ? (
            <TBadge variant="success">Chain valid</TBadge>
          ) : state.status === "broken" ? (
            <TAlert
              variant="error"
              title={`First broken event: ${state.firstBrokenId}`}
            >
              The audit hash chain failed verification at this event. Treat
              later events in this tenant as unverified until investigated.
            </TAlert>
          ) : state.status === "error" ? (
            <TAlert variant="error" title="Could not verify chain">
              <p className="text-pretty">{state.message}</p>
              <p className="text-[12px]/[16px]">
                Retry with Verify chain once the API is reachable.
              </p>
            </TAlert>
          ) : null}
        </div>
      </div>
    </TCard>
  );
}
