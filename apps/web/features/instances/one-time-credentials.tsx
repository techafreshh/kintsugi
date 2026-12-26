"use client";

import type React from "react";
import { useEffect, useRef, useState } from "react";
import {
  Badge,
  Button,
  Callout,
  Icon,
  Separator,
} from "@/components/techa/reui/kit";
import { ErrorWorkflowInstaller } from "./error-workflow-installer";
import { SendTestFailureControl } from "./send-test-failure-control";
import type { OneTimeCredentials as OneTimeCredentialsView } from "./types";

/**
 * One-time hook credentials surface: shows the hook URL and secret exactly
 * once, then composes the shared Error Workflow installer and test-failure
 * control so onboarding and instance rows stay in sync.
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
      <Callout variant="info" title="Save these credentials now">
        <p className="text-pretty text-sm">
          The hook URL and webhook secret are shown once. They are not
          retrievable after this dialog closes or the page reloads, and the
          secret is never stored in plaintext on the server.
        </p>
      </Callout>

      <section className="bg-muted/30 border-border flex min-w-0 flex-col gap-2 rounded-lg border p-3">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-medium">Hook URL</h3>
            <Badge variant="outline" className="font-mono">
              Header
            </Badge>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="w-full sm:w-auto"
            onClick={() => {
              void copyText(credentials.hookUrl, "Hook URL");
            }}
          >
            <Icon name="CopyIcon" size={14} />
            Copy hook URL
          </Button>
        </div>
        <code
          translate="no"
          className="bg-background border-border block min-w-0 rounded-md border px-2 py-1.5 font-mono text-xs break-all whitespace-pre-wrap"
        >
          {credentials.hookUrl}
        </code>
      </section>

      <section className="bg-muted/30 border-border flex min-w-0 flex-col gap-2 rounded-lg border p-3">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-medium">Webhook secret</h3>
            <Badge variant="outline" className="font-mono">
              x-kintsugi-secret
            </Badge>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="w-full sm:w-auto"
            onClick={() => {
              void copyText(credentials.webhookSecret, "Webhook secret");
            }}
          >
            <Icon name="CopyIcon" size={14} />
            Copy webhook secret
          </Button>
        </div>
        <code
          translate="no"
          className="bg-background border-border block min-w-0 rounded-md border px-2 py-1.5 font-mono text-xs break-all whitespace-pre-wrap"
        >
          {credentials.webhookSecret}
        </code>
      </section>

      <p
        aria-live="polite"
        role="status"
        className="text-muted-foreground min-h-4 text-pretty text-xs"
      >
        {copyStatus ?? ""}
      </p>

      <Separator />

      <ErrorWorkflowInstaller
        instanceId={credentials.instanceId}
        hookUrl={credentials.hookUrl}
        webhookSecret={credentials.webhookSecret}
      />
      <SendTestFailureControl instanceId={credentials.instanceId} />
    </div>
  );
}
