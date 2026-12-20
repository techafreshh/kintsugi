import type React from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import type { AuditVerifyState } from "./types";

/**
 * Chain verification card: asks the server to recompute the tenant audit hash
 * chain and renders the explicit idle, verifying, valid, broken, and error
 * outcomes. No hashing runs in the browser.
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
    <Card className="min-w-0">
      <CardHeader className="gap-1.5 border-b border-border">
        <CardTitle render={<h2 />} className="text-base">
          Chain verification
        </CardTitle>
        <CardDescription className="text-pretty">
          Verification recomputes every event hash and linkage on the server;
          hashing never runs in this browser.
        </CardDescription>
      </CardHeader>
      <CardPanel className="flex min-w-0 flex-col gap-3 pt-4">
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
          <Button
            type="button"
            onClick={onVerify}
            loading={verifying}
            disabled={verifying}
            className="w-full sm:w-auto"
          >
            Verify chain
          </Button>
          <p className="text-xs text-pretty text-muted-foreground">
            {verifying
              ? "Verifying chain…"
              : "Checks the stored hash chain from the first event onward."}
          </p>
        </div>
        <div aria-live="polite" className="min-w-0">
          {state.status === "valid" ? (
            <Badge variant="success" size="default">
              Chain valid
            </Badge>
          ) : state.status === "broken" ? (
            <Alert variant="error" className="min-w-0">
              <AlertTitle className="break-all">
                First broken event: {state.firstBrokenId}
              </AlertTitle>
              <AlertDescription>
                The audit hash chain failed verification at this event. Treat
                later events in this tenant as unverified until investigated.
              </AlertDescription>
            </Alert>
          ) : state.status === "error" ? (
            <Alert variant="error" className="min-w-0">
              <AlertTitle>Could not verify chain</AlertTitle>
              <AlertDescription>
                <p className="text-pretty">{state.message}</p>
                <p className="text-xs">
                  Retry with Verify chain once the API is reachable.
                </p>
              </AlertDescription>
            </Alert>
          ) : null}
        </div>
      </CardPanel>
    </Card>
  );
}
