"use client";

import type React from "react";
import { useEffect, useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ErrorWorkflowInstaller } from "./error-workflow-installer";
import { SendTestFailureControl } from "./send-test-failure-control";
import type { OneTimeCredentials as OneTimeCredentialsView } from "./types";

/**
 * One-time hook credentials surface: shows the hook URL and secret exactly
 * once, then composes the shared Error Workflow installer and test-failure
 * control so onboarding and persistent instance rows stay in sync.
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
    <div className="flex min-w-0 flex-col gap-4">
      <Alert variant="info" className="min-w-0">
        <AlertTitle>Save these credentials now</AlertTitle>
        <AlertDescription>
          <p className="text-pretty">
            The hook URL and webhook secret are shown once. They are not
            retrievable after this dialog closes or the page reloads, and the
            secret is never stored in plaintext on the server.
          </p>
        </AlertDescription>
      </Alert>

      <section className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-muted/20 p-3">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-medium text-foreground">Hook URL</h3>
          <Button
            variant="outline"
            size="sm"
            className="w-full sm:w-auto"
            onClick={() => {
              void copyText(credentials.hookUrl, "Hook URL");
            }}
          >
            Copy hook URL
          </Button>
        </div>
        <code
          translate="no"
          className="block min-w-0 break-all whitespace-pre-wrap rounded-md border border-border bg-background px-2 py-1.5 font-mono text-xs text-foreground"
        >
          {credentials.hookUrl}
        </code>
      </section>

      <section className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-muted/20 p-3">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-medium text-foreground">
            Webhook secret
          </h3>
          <Button
            variant="outline"
            size="sm"
            className="w-full sm:w-auto"
            onClick={() => {
              void copyText(credentials.webhookSecret, "Webhook secret");
            }}
          >
            Copy webhook secret
          </Button>
        </div>
        <code
          translate="no"
          className="block min-w-0 break-all whitespace-pre-wrap rounded-md border border-border bg-background px-2 py-1.5 font-mono text-xs text-foreground"
        >
          {credentials.webhookSecret}
        </code>
      </section>

      <p
        aria-live="polite"
        role="status"
        className="min-h-4 text-pretty text-xs text-muted-foreground"
      >
        {copyStatus}
      </p>

      <ErrorWorkflowInstaller
        instanceId={credentials.instanceId}
        hookUrl={credentials.hookUrl}
        webhookSecret={credentials.webhookSecret}
      />
      <SendTestFailureControl instanceId={credentials.instanceId} />
    </div>
  );
}
