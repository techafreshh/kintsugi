"use client";

import type React from "react";
import {
  Badge,
  Button,
  Callout,
  Panel,
  Spinner,
} from "@/components/techa/reui/kit";
import type { AuditVerifyState } from "./types";

/**
 * Chain verification card adapted from ReUI `Monitoring4`: asks the server to
 * recompute the tenant audit hash chain and renders the explicit idle,
 * verifying, valid, broken, and error outcomes. No hashing runs in the browser.
 */
export function VerifyPanel({
  state,
  onVerify,
}: {
  state: AuditVerifyState;
  onVerify: () => void;
}): React.ReactElement {
  const verifying = state.status === "verifying";
  return (
    <Panel
      title="Chain verification"
      description="Verification recomputes every event hash and linkage on the server; hashing never runs in this browser."
      contentClassName="flex min-w-0 flex-col gap-3"
    >
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
        <Button
          type="button"
          onClick={onVerify}
          disabled={verifying}
          aria-busy={verifying || undefined}
          className="w-full sm:w-auto"
        >
          {verifying ? <Spinner className="size-3.5" /> : null}
          Verify chain
        </Button>
        <p className="text-muted-foreground text-pretty text-xs">
          {verifying
            ? "Verifying chain…"
            : "Checks the stored hash chain from the first event onward."}
        </p>
      </div>
      <div aria-live="polite" className="min-w-0">
        {state.status === "valid" ? (
          <Badge variant="success-light">Chain valid</Badge>
        ) : state.status === "broken" ? (
          <Callout
            variant="error"
            title={`First broken event: ${state.firstBrokenId}`}
          >
            The audit hash chain failed verification at this event. Treat later
            events in this tenant as unverified until investigated.
          </Callout>
        ) : state.status === "error" ? (
          <Callout variant="error" title="Could not verify chain">
            <p className="text-pretty">{state.message}</p>
            <p className="text-xs">
              Retry with Verify chain once the API is reachable.
            </p>
          </Callout>
        ) : null}
      </div>
    </Panel>
  );
}
