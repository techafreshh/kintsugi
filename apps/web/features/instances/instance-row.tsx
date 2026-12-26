"use client";

import Link from "next/link";
import type React from "react";
import { useState } from "react";
import { normalizeInstanceScopes } from "@kintsugi/shared";
import {
  Badge,
  Button,
  Callout,
  Card,
  CardContent,
  CardFooter,
  badgeVariant,
} from "@/components/techa/reui/kit";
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
      <dt className="text-muted-foreground text-xs font-medium">{label}</dt>
      <dd className="min-w-0 font-mono text-xs tabular-nums">{children}</dd>
    </div>
  );
}

/** One connected-instance card with status badges, last event, and actions. */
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

  const badges = (
    <>
      <Badge
        variant={badgeVariant(statusBadgeVariantFor(item.status))}
        className="font-mono"
      >
        {statusLabel(item.status)}
      </Badge>
      <Badge
        variant={badgeVariant(healthBadgeVariant(item.healthStatus))}
        className="font-mono"
      >
        {healthLabel(item.healthStatus)}
      </Badge>
      <Badge
        variant={badgeVariant(deploymentBadgeVariant(item.deploymentType))}
        className="font-mono"
      >
        {deploymentTypeLabel(item.deploymentType)}
      </Badge>
      {scopeNotice !== null ? (
        <Badge
          variant="warning-light"
          className="font-mono"
          data-scope-state={currentScopeState}
        >
          {scopeBadgeLabel(scopes)}
        </Badge>
      ) : null}
    </>
  );

  const meta = (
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
              <Badge key={scope} variant="outline" className="font-mono">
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
              variant={badgeVariant(lastEventBadgeVariant(lastEvent))}
              className="font-mono"
            >
              {lastEventStatusLabel(lastEvent)}
            </Badge>
            <Link
              href={failureDetailPath(lastEvent.failureId)}
              title={lastEvent.failureId}
              aria-label={`View failure ${lastEvent.failureId} (${lastEventStatusLabel(lastEvent)})`}
              className="min-w-0 break-all underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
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
  );

  const feedbackNode =
    feedback === null ? null : (
      <Callout
        variant={feedback.kind === "success" ? "success" : "error"}
        title={instanceFeedbackTitle(feedback.action, feedback.kind)}
      >
        <p className="text-pretty break-words">{feedback.message}</p>
        {rotatedSecret !== null ? (
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="text-xs font-medium">
              New webhook secret (shown once)
            </span>
            <code
              translate="no"
              className="bg-background border-border block min-w-0 rounded-md border px-2 py-1.5 font-mono text-xs break-all"
            >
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
              <span aria-live="polite" className="text-muted-foreground text-xs">
                {copiedSecret ? "Secret copied." : ""}
              </span>
            </div>
          </div>
        ) : null}
      </Callout>
    );

  const rowActions = actions.map((action) => {
    const copy = instanceActionCopy(action);
    return {
      key: action,
      label: copy.label,
      variant: copy.rowVariant === "outline" ? ("outline" as const) : ("destructive" as const),
      disabled: anyPending,
      onClick: () => onRequestAction(item, action),
    };
  });

  const title =
    item.label.trim() === "" ? "Unnamed instance" : item.label;
  const subtitle = item.baseUrl.trim() === "" ? "—" : item.baseUrl;

  return (
    <Card aria-busy={pendingAction !== null || undefined}>
      <CardContent className="flex min-w-0 flex-col gap-3">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {badges}
          </div>
          <h2 className="cn-font-heading text-balance text-base leading-snug font-medium break-words">
            {title}
          </h2>
          <p className="text-muted-foreground font-mono text-xs break-all">
            {subtitle}
          </p>
        </div>

        {scopeNotice !== null ? (
          <Callout variant="warning" title={scopeNotice.title}>
            <p className="text-pretty break-words text-xs">
              {scopeNotice.description}
            </p>
          </Callout>
        ) : null}

        {meta}
        {feedbackNode}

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
      </CardContent>

      {suppressActions ? null : (
        <CardFooter className="flex min-w-0 flex-wrap items-center gap-2 py-3">
          {rowActions.length > 0 ? (
            <div className="flex min-w-0 w-full flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              {rowActions.map((action) => (
                <Button
                  key={action.key}
                  variant={action.variant}
                  size="sm"
                  className="w-full sm:w-auto"
                  disabled={action.disabled}
                  onClick={action.onClick}
                >
                  {action.label}
                </Button>
              ))}
              {pendingAction !== null ? (
                <span aria-live="polite" className="text-muted-foreground text-xs">
                  {instanceActionCopy(pendingAction).pendingLabel}
                </span>
              ) : null}
            </div>
          ) : (
            <p className="text-muted-foreground text-pretty text-xs">
              This instance is disconnected. Rotate and disconnect actions are
              unavailable; connect it again to receive new failures.
            </p>
          )}
        </CardFooter>
      )}
    </Card>
  );
}
