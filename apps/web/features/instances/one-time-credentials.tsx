"use client";

import type React from "react";
import { useEffect, useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { sendTestFailure } from "./client";
import {
  errorWorkflowFilename,
  serializeErrorWorkflow,
} from "./error-workflow";
import type { OneTimeCredentials as OneTimeCredentialsView } from "./types";

type TestFailureState =
  | { status: "idle" }
  | { status: "success"; failureId: string; created: boolean }
  | { status: "error"; message: string };

/**
 * One-time hook credentials surface: shows the hook URL and secret exactly
 * once, offers Error Workflow JSON copy/download, and sends a test failure
 * through the authenticated API route.
 */
export function OneTimeCredentials({
  credentials,
}: {
  credentials: OneTimeCredentialsView;
}): React.ReactElement {
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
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

  function downloadWorkflow(): void {
    const content = serializeErrorWorkflow(
      credentials.hookUrl,
      credentials.webhookSecret,
    );
    try {
      const blob = new Blob([content], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = errorWorkflowFilename();
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setCopyStatus("Error Workflow JSON downloaded.");
    } catch {
      setCopyStatus(
        "Could not download the workflow automatically. Copy the JSON instead.",
      );
    }
  }

  async function handleSendTestFailure(): Promise<void> {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setTestState({ status: "idle" });
    const result = await sendTestFailure(credentials.instanceId);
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
        <code translate="no" className="block min-w-0 break-all whitespace-pre-wrap rounded-md border border-border bg-background px-2 py-1.5 font-mono text-xs text-foreground">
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
        <code translate="no" className="block min-w-0 break-all whitespace-pre-wrap rounded-md border border-border bg-background px-2 py-1.5 font-mono text-xs text-foreground">
          {credentials.webhookSecret}
        </code>
      </section>

      <section className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-muted/20 p-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="text-xs font-medium text-foreground">
            Install the Error Workflow
          </h3>
          <p className="text-pretty text-xs text-muted-foreground">
            Import this prebuilt Error Trigger workflow into n8n. It posts
            failed executions to the hook URL with the
            <span className="font-mono"> x-kintsugi-secret </span>
            header.
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Button
            variant="outline"
            size="sm"
            className="w-full sm:w-auto"
            onClick={downloadWorkflow}
          >
            Download Error Workflow JSON
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="w-full sm:w-auto"
            onClick={() => {
              void copyText(
                serializeErrorWorkflow(
                  credentials.hookUrl,
                  credentials.webhookSecret,
                ),
                "Error Workflow JSON",
              );
            }}
          >
            Copy Error Workflow JSON
          </Button>
        </div>
      </section>

      <section className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-muted/20 p-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="text-xs font-medium text-foreground">
            Send a test failure
          </h3>
          <p className="text-pretty text-xs text-muted-foreground">
            Creates one synthetic failure for this instance through the
            authenticated API so you can confirm the intake path end to end.
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <Button
            variant="secondary"
            size="sm"
            className="w-full sm:w-auto"
            loading={sending}
            disabled={sending}
            onClick={() => {
              void handleSendTestFailure();
            }}
          >
            Send test failure
          </Button>
          <span aria-live="polite" className="text-xs text-muted-foreground">
            {sending ? "Sending test failure…" : ""}
          </span>
        </div>
        {testState.status === "success" ? (
          <Alert variant="success" className="min-w-0">
            <AlertTitle>Test failure sent</AlertTitle>
            <AlertDescription>
              <p className="break-words text-pretty">
                The API returned failure id{" "}
                <code translate="no" className="break-all font-mono text-xs text-foreground">
                  {testState.failureId}
                </code>
                {testState.created
                  ? "."
                  : " (an existing test failure was reused)."}
              </p>
            </AlertDescription>
          </Alert>
        ) : null}
        {testState.status === "error" ? (
          <Alert variant="error" className="min-w-0">
            <AlertTitle>Test failure failed</AlertTitle>
            <AlertDescription>
              <p className="break-words text-pretty">{testState.message}</p>
            </AlertDescription>
          </Alert>
        ) : null}
      </section>

      <p
        aria-live="polite"
        role="status"
        className="min-h-4 text-pretty text-xs text-muted-foreground"
      >
        {copyStatus}
      </p>
    </div>
  );
}
