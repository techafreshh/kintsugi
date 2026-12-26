"use client";

import type React from "react";
import { useEffect, useRef, useState } from "react";
import Integrations3 from "@/components/techa/app-ui/integrations/Integrations3";
import { ErrorWorkflowInstaller } from "./error-workflow-installer";
import { SendTestFailureControl } from "./send-test-failure-control";
import type { OneTimeCredentials as OneTimeCredentialsView } from "./types";

/**
 * One-time hook credentials surface (Teacha `Integrations3`): shows the hook
 * URL and secret exactly once, then composes the shared Error Workflow
 * installer and test-failure control so onboarding and instance rows stay in sync.
 */
export function OneTimeCredentials({
  credentials,
}: {
  credentials: OneTimeCredentialsView;
}): React.ReactElement {
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  async function copyText(text: string, label: string): Promise<void> {
    try {
      if (
        typeof navigator === "undefined" ||
        navigator.clipboard === undefined ||
        typeof navigator.clipboard.writeText !== "function"
      ) {
        throw new Error("clipboard unavailable");
      }
      await navigator.clipboard.writeText(text);
      if (aliveRef.current) setCopyStatus(`${label} copied.`);
    } catch {
      if (aliveRef.current) {
        setCopyStatus(
          `Could not copy ${label.toLowerCase()} automatically. Select the text and copy it manually.`,
        );
      }
    }
  }

  return (
    <Integrations3
      hookUrl={credentials.hookUrl}
      webhookSecret={credentials.webhookSecret}
      copyStatus={copyStatus}
      onCopyHookUrl={() => {
        void copyText(credentials.hookUrl, "Hook URL");
      }}
      onCopySecret={() => {
        void copyText(credentials.webhookSecret, "Webhook secret");
      }}
    >
      <ErrorWorkflowInstaller
        instanceId={credentials.instanceId}
        hookUrl={credentials.hookUrl}
        webhookSecret={credentials.webhookSecret}
      />
      <SendTestFailureControl instanceId={credentials.instanceId} />
    </Integrations3>
  );
}
