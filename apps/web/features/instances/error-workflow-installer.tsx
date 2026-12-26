"use client";

import type React from "react";
import { useEffect, useRef, useState } from "react";
import {
  Button,
  Callout,
  Icon,
  Spinner,
} from "@/components/techa/reui/kit";
import { fetchErrorWorkflow } from "./client";
import {
  ERROR_WORKFLOW_SECRET_PLACEHOLDER,
  ERROR_WORKFLOW_TOKEN_PLACEHOLDER,
  errorWorkflowFilename,
  serializeErrorWorkflow,
} from "./error-workflow";

export interface ErrorWorkflowInstallerProps {
  instanceId: string;
  /** Hook URL held only during onboarding; absent after reload. */
  hookUrl?: string | null;
  /** One-time or freshly rotated secret held only in component state. */
  webhookSecret?: string | null;
}

type InstallerAction = "download" | "copy";

type ResolvedWorkflow =
  | { ok: true; content: string }
  | { ok: false; message: string };

/**
 * Error Workflow JSON installer shared by onboarding and active instance rows.
 * Serializes locally when the one-time hook credentials are in memory; after
 * reload it fetches the canonical placeholder workflow from the API and posts
 * a freshly rotated secret when one is available.
 */
export function ErrorWorkflowInstaller({
  instanceId,
  hookUrl,
  webhookSecret,
}: ErrorWorkflowInstallerProps): React.ReactElement {
  const [busy, setBusy] = useState<InstallerAction | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const aliveRef = useRef(true);
  const busyRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const hook = (hookUrl ?? "").trim();
  const secret = (webhookSecret ?? "").trim();
  const usesLocalCredentials = hook !== "" && secret !== "";

  async function resolveWorkflow(): Promise<ResolvedWorkflow> {
    if (usesLocalCredentials) {
      return { ok: true, content: serializeErrorWorkflow(hook, secret) };
    }
    const result = await fetchErrorWorkflow(
      instanceId,
      secret === "" ? {} : { webhookSecret: secret },
    );
    if (!result.ok) return { ok: false, message: result.message };
    return { ok: true, content: result.workflowJson };
  }

  function downloadWorkflow(content: string): boolean {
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
      return true;
    } catch {
      return false;
    }
  }

  async function copyWorkflowJson(content: string): Promise<boolean> {
    try {
      if (
        typeof navigator === "undefined" ||
        navigator.clipboard === undefined ||
        typeof navigator.clipboard.writeText !== "function"
      ) {
        return false;
      }
      await navigator.clipboard.writeText(content);
      return true;
    } catch {
      return false;
    }
  }

  async function runAction(action: InstallerAction): Promise<void> {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(action);
    setSuccess(null);
    setError(null);
    const resolved = await resolveWorkflow();
    if (!aliveRef.current) {
      busyRef.current = false;
      return;
    }
    if (!resolved.ok) {
      busyRef.current = false;
      setBusy(null);
      setError(resolved.message);
      return;
    }
    if (action === "download") {
      const downloaded = downloadWorkflow(resolved.content);
      busyRef.current = false;
      setBusy(null);
      if (downloaded) {
        setSuccess("Error Workflow JSON downloaded.");
      } else {
        setError(
          "Could not download the workflow automatically. Copy the JSON instead.",
        );
      }
      return;
    }
    const copied = await copyWorkflowJson(resolved.content);
    if (!aliveRef.current) {
      busyRef.current = false;
      return;
    }
    busyRef.current = false;
    setBusy(null);
    if (copied) {
      setSuccess("Error Workflow JSON copied.");
    } else {
      setError(
        "Could not copy the Error Workflow JSON automatically. Use Download Error Workflow JSON instead.",
      );
    }
  }

  return (
    <section className="bg-muted/30 border-border flex min-w-0 flex-col gap-3 rounded-lg border p-3">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex items-center gap-2">
          <Icon name="FileJsonIcon" size={16} className="text-muted-foreground" />
          <h3 className="text-sm font-medium">Install the Error Workflow</h3>
        </div>
        <p className="text-muted-foreground text-pretty text-xs">
          Import this prebuilt Error Trigger workflow into n8n. It posts failed
          executions to the hook URL with the
          <span className="font-mono"> x-kintsugi-secret </span>
          header.
        </p>
        {usesLocalCredentials ? null : (
          <p className="text-muted-foreground text-pretty text-xs">
            {secret !== "" ? (
              <>
                This workflow includes the new webhook secret from the latest
                rotation. Replace the{" "}
                <code translate="no" className="font-mono">
                  {ERROR_WORKFLOW_TOKEN_PLACEHOLDER}
                </code>{" "}
                placeholder with your saved hook token before importing into
                n8n.
              </>
            ) : (
              <>
                Because the saved hook URL and webhook secret are not
                retrievable after onboarding, this workflow uses the{" "}
                <code translate="no" className="font-mono">
                  {ERROR_WORKFLOW_TOKEN_PLACEHOLDER}
                </code>{" "}
                and{" "}
                <code translate="no" className="font-mono">
                  {ERROR_WORKFLOW_SECRET_PLACEHOLDER}
                </code>{" "}
                placeholders. Replace them with the values you saved during
                onboarding before importing into n8n.
              </>
            )}
          </p>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button
          variant="outline"
          size="sm"
          className="w-full sm:w-auto"
          disabled={busy !== null}
          aria-busy={busy === "download" || undefined}
          onClick={() => {
            void runAction("download");
          }}
        >
          {busy === "download" ? <Spinner className="size-3.5" /> : <Icon name="DownloadIcon" size={14} />}
          Download Error Workflow JSON
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="w-full sm:w-auto"
          disabled={busy !== null}
          aria-busy={busy === "copy" || undefined}
          onClick={() => {
            void runAction("copy");
          }}
        >
          {busy === "copy" ? <Spinner className="size-3.5" /> : <Icon name="CopyIcon" size={14} />}
          Copy Error Workflow JSON
        </Button>
      </div>
      <p
        aria-live="polite"
        role="status"
        className="text-muted-foreground min-h-4 text-pretty text-xs break-words"
      >
        {busy === "download"
          ? "Preparing Error Workflow download…"
          : busy === "copy"
            ? "Copying Error Workflow JSON…"
            : success ?? ""}
      </p>
      {error !== null ? (
        <Callout variant="error" title="Error Workflow failed">
          <p className="text-pretty break-words">{error}</p>
        </Callout>
      ) : null}
    </section>
  );
}
