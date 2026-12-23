"use client";

import Link from "next/link";
import type React from "react";
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { normalizeInstanceScopes } from "@kintsugi/shared";
import { failureDetailPath } from "@/features/failures/list/paths";
import {
  availableInstanceActions,
  instanceActionCopy,
  instanceFeedbackTitle,
  isActiveInstance,
} from "./actions";
import { ErrorWorkflowInstaller } from "./error-workflow-installer";
import { SendTestFailureControl } from "./send-test-failure-control";
import {
  deploymentBadgeVariant,
  deploymentTypeLabel,
  healthBadgeVariant,
  healthLabel,
  lastCheckedLabel,
  lastEventBadgeVariant,
  lastEventStatusLabel,
  lastEventTimestampLabel,
  scopeBadgeLabel,
  scopeState,
  scopeWarning,
  statusBadgeVariantFor,
  statusLabel,
} from "./format";
import type {
  InstanceAction,
  InstanceItem,
  InstanceLastEvent,
  InstanceRowFeedback,
} from "./types";

export interface InstanceRowProps {
  item: InstanceItem;
  lastEvent: InstanceLastEvent | null;
  feedback: InstanceRowFeedback | null;
  /** Action in flight for this row; null when another row or none is pending. */
  pendingAction: InstanceAction | null;
  /** Disables every row action while any mutation is in flight. */
  anyPending: boolean;
  /** Hides the action footer while the onboarding wizard owns the screen. */
  suppressActions: boolean;
  onRequestAction: (item: InstanceItem, action: InstanceAction) => void;
}

function MetaItem({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 font-mono tabular-nums">{children}</dd>
    </div>
  );
}

/** One connected-instance Card with status badges, last event, and actions. */
export function InstanceRow({
  item,
  lastEvent,
  feedback,
  pendingAction,
  anyPending,
  suppressActions,
  onRequestAction,
}: InstanceRowProps): React.ReactElement {
  const actions = availableInstanceActions(item.status);
  const rotatedSecret =
    feedback !== null &&
    feedback.action === "rotate" &&
    feedback.kind === "success"
      ? feedback.webhookSecret
      : null;
  const showPersistentControls =
    isActiveInstance(item.status) && !suppressActions;
  const [copiedSecret, setCopiedSecret] = useState(false);
  const scopes = normalizeInstanceScopes(item.scopes);
  const currentScopeState = scopeState(scopes);
  const scopeNotice = scopeWarning(scopes);
  const recordedScopes = scopes.filter((scope) => scope.trim() !== "");

  async function copyRotatedSecret(secret: string): Promise<void> {
    try {
      if (
        typeof navigator !== "undefined" &&
        navigator.clipboard !== undefined &&
        typeof navigator.clipboard.writeText === "function"
      ) {
        await navigator.clipboard.writeText(secret);
        setCopiedSecret(true);
        return;
      }
      throw new Error("clipboard unavailable");
    } catch {
      setCopiedSecret(false);
    }
  }

  return (
    <Card
      className="min-w-0"
      aria-busy={pendingAction !== null ? true : undefined}
    >
      <CardHeader className="gap-2 border-b border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Badge
            variant={statusBadgeVariantFor(item.status)}
            size="sm"
            className="font-mono"
          >
            {statusLabel(item.status)}
          </Badge>
          <Badge
            variant={healthBadgeVariant(item.healthStatus)}
            size="sm"
            className="font-mono"
          >
            {healthLabel(item.healthStatus)}
          </Badge>
          <Badge
            variant={deploymentBadgeVariant(item.deploymentType)}
            size="sm"
            className="font-mono"
          >
            {deploymentTypeLabel(item.deploymentType)}
          </Badge>
          {scopeNotice !== null ? (
            <Badge
              variant="warning"
              size="sm"
              className="font-mono"
              data-scope-state={currentScopeState}
            >
              {scopeBadgeLabel(scopes)}
            </Badge>
          ) : null}
        </div>
        <CardTitle
          render={<h2 />}
          className="text-balance break-words text-base font-semibold"
        >
          {item.label.trim() === "" ? "Unnamed instance" : item.label}
        </CardTitle>
        <CardDescription className="min-w-0 break-all font-mono text-xs">
          {item.baseUrl.trim() === "" ? "—" : item.baseUrl}
        </CardDescription>
      </CardHeader>
      <CardPanel className="flex min-w-0 flex-col gap-3 pt-4">
        {scopeNotice !== null ? (
          <Alert variant="warning" className="min-w-0">
            <AlertTitle>{scopeNotice.title}</AlertTitle>
            <AlertDescription>
              <p className="break-words text-pretty">
                {scopeNotice.description}
              </p>
            </AlertDescription>
          </Alert>
        ) : null}
        <dl className="flex min-w-0 flex-wrap gap-x-5 gap-y-2 text-xs">
          <MetaItem label="Type">
            {deploymentTypeLabel(item.deploymentType)}
          </MetaItem>
          <MetaItem label="Health">{healthLabel(item.healthStatus)}</MetaItem>
          <MetaItem label="Scopes">
            {recordedScopes.length === 0 ? (
              "Not recorded"
            ) : (
              <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
                {recordedScopes.map((scope) => (
                  <Badge
                    key={scope}
                    variant="outline"
                    size="sm"
                    className="font-mono"
                  >
                    {scope.trim()}
                  </Badge>
                ))}
              </span>
            )}
          </MetaItem>
          <MetaItem label="Last event">
            {lastEvent === null ? (
              "—"
            ) : (
              <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
                <Badge
                  variant={lastEventBadgeVariant(lastEvent)}
                  size="sm"
                  className="font-mono"
                >
                  {lastEventStatusLabel(lastEvent)}
                </Badge>
                <Link
                  href={failureDetailPath(lastEvent.failureId)}
                  title={lastEvent.failureId}
                  aria-label={`View failure ${lastEvent.failureId} (${lastEventStatusLabel(lastEvent)})`}
                  className="min-w-0 break-all rounded-sm underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card"
                >
                  {lastEventTimestampLabel(lastEvent)}
                </Link>
              </span>
            )}
          </MetaItem>
          <MetaItem label="Last checked">
            <time dateTime={item.lastCheckedAt ?? undefined}>
              {lastCheckedLabel(item.lastCheckedAt)}
            </time>
          </MetaItem>
        </dl>

        {feedback !== null ? (
          <Alert
            variant={feedback.kind === "success" ? "success" : "error"}
            className="min-w-0"
          >
            <AlertTitle>
              {instanceFeedbackTitle(feedback.action, feedback.kind)}
            </AlertTitle>
            <AlertDescription>
              <p className="break-words text-pretty">{feedback.message}</p>
              {rotatedSecret !== null ? (
                <div className="flex min-w-0 flex-col gap-1.5">
                  <span className="text-xs font-medium text-foreground">
                    New webhook secret (shown once)
                  </span>
                  <code translate="no" className="block min-w-0 break-all rounded-md border border-border bg-muted/40 px-2 py-1.5 font-mono text-xs text-foreground">
                    {rotatedSecret}
                  </code>
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full sm:w-auto"
                      onClick={() => {
                        void copyRotatedSecret(rotatedSecret);
                      }}
                    >
                      Copy secret
                    </Button>
                    <span
                      aria-live="polite"
                      className="text-xs text-muted-foreground"
                    >
                      {copiedSecret ? "Secret copied." : ""}
                    </span>
                  </div>
                </div>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : null}

        {showPersistentControls ? (
          <>
            <ErrorWorkflowInstaller
              instanceId={item.id}
              webhookSecret={rotatedSecret}
            />
            <SendTestFailureControl
              instanceId={item.id}
              disabled={anyPending}
            />
          </>
        ) : null}
      </CardPanel>

      {suppressActions ? null : (
        <CardFooter className="min-w-0 border-t border-border">
          {actions.length > 0 ? (
            <div className="flex w-full min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              {actions.map((action) => {
                const copy = instanceActionCopy(action);
                return (
                  <Button
                    key={action}
                    variant={copy.rowVariant}
                    size="sm"
                    className="w-full sm:w-auto"
                    disabled={anyPending}
                    onClick={() => onRequestAction(item, action)}
                  >
                    {copy.label}
                  </Button>
                );
              })}
              {pendingAction !== null ? (
                <span
                  aria-live="polite"
                  className="text-xs text-muted-foreground"
                >
                  {instanceActionCopy(pendingAction).pendingLabel}
                </span>
              ) : null}
            </div>
          ) : (
            <p className="text-pretty text-xs text-muted-foreground">
              This instance is disconnected. Rotate and disconnect actions are
              unavailable; connect it again to receive new failures.
            </p>
          )}
        </CardFooter>
      )}
    </Card>
  );
}
