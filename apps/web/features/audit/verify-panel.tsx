import type React from "react";
import Monitoring4 from "@/components/techa/app-ui/monitoring/Monitoring4";
import type { AuditVerifyState } from "./types";

/**
 * Chain verification card (Teacha `Monitoring4`): asks the server to recompute
 * the tenant audit hash chain and renders the explicit idle, verifying, valid,
 * broken, and error outcomes. No hashing runs in the browser.
 */
export function VerifyPanel({
  state,
  onVerify,
}: {
  state: AuditVerifyState;
  onVerify: () => void;
}): React.ReactElement {
  return <Monitoring4 state={state} onVerify={onVerify} />;
}
