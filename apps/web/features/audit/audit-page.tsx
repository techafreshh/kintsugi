"use client";

import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { TBadge } from "@/components/techa/kit";
import { AuditEmptyState, AuditErrorState, AuditLoadingState } from "./audit-states";
import { AuditTable } from "./audit-table";
import { fetchAuditEvents, verifyAuditChain } from "./client";
import type { AuditEventItem, AuditVerifyState } from "./types";
import { VerifyPanel } from "./verify-panel";

type AuditLoadState =
  | { status: "loading" }
  | { status: "ready"; events: AuditEventItem[] }
  | { status: "error"; message: string };

function eventCountLabel(count: number): string {
  return `${count} ${count === 1 ? "event" : "events"}`;
}

/**
 * `/app/audit` client screen: loads the tenant audit events newest-first,
 * runs server-side chain verification on demand, and exposes loading, empty,
 * error, disabled, valid, and broken states explicitly.
 */
export function AuditPage(): React.ReactElement {
  const [state, setState] = useState<AuditLoadState>({ status: "loading" });
  const [verifyState, setVerifyState] = useState<AuditVerifyState>({
    status: "idle",
  });
  const [reloadKey, setReloadKey] = useState(0);
  const requestRef = useRef(0);
  const verifyRequestRef = useRef(0);
  const aliveRef = useRef(true);
  const verifyInFlightRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    verifyRequestRef.current += 1;
    verifyInFlightRef.current = false;
    setVerifyState({ status: "idle" });
    setState({ status: "loading" });
    void fetchAuditEvents().then((result) => {
      if (requestRef.current !== requestId) return;
      if (result.ok) {
        setState({ status: "ready", events: result.events });
        return;
      }
      setState({ status: "error", message: result.message });
    });
    return () => {
      if (requestRef.current === requestId) requestRef.current += 1;
    };
  }, [reloadKey]);

  const handleRetry = useCallback((): void => {
    setReloadKey((value) => value + 1);
  }, []);

  const handleVerify = useCallback(async (): Promise<void> => {
    if (verifyInFlightRef.current) return;
    verifyInFlightRef.current = true;
    const requestId = verifyRequestRef.current + 1;
    verifyRequestRef.current = requestId;
    setVerifyState({ status: "verifying" });
    const result = await verifyAuditChain();
    if (!aliveRef.current || verifyRequestRef.current !== requestId) return;
    verifyInFlightRef.current = false;
    if (result.ok) {
      if (result.result.valid) {
        setVerifyState({ status: "valid" });
      } else {
        setVerifyState({
          status: "broken",
          firstBrokenId: result.result.firstBrokenId,
        });
      }
      return;
    }
    setVerifyState({ status: "error", message: result.message });
  }, []);

  const countLabel =
    state.status === "ready" ? eventCountLabel(state.events.length) : "";

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <header className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 className="text-balance text-[24px]/[30px] font-[450] tracking-[-0.02em] text-neutral-900 dark:text-neutral-100 sm:text-[28px]/[34px]">
            Audit
          </h1>
          {state.status === "ready" ? (
            <TBadge variant="outline" className="font-mono">
              {countLabel}
            </TBadge>
          ) : null}
        </div>
        <p className="max-w-2xl text-pretty text-[14px]/[20px] text-neutral-900/66 dark:text-neutral-100/66">
          Every automated decision made by the repair pipeline, listed newest
          first with its hash chain. Verify the chain on the server at any time.
        </p>
      </header>

      <VerifyPanel
        state={verifyState}
        onVerify={() => {
          void handleVerify();
        }}
      />

      {state.status === "loading" ? (
        <AuditLoadingState />
      ) : state.status === "error" ? (
        <AuditErrorState message={state.message} onRetry={handleRetry} />
      ) : state.events.length === 0 ? (
        <AuditEmptyState />
      ) : (
        <AuditTable events={state.events} countLabel={countLabel} />
      )}
    </div>
  );
}
