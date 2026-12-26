"use client";

import Link from "next/link";
import type React from "react";
import { useState } from "react";
import Integrations2 from "@/components/techa/app-ui/integrations/Integrations2";
import { TAlert, TBadge, TButton, toTBadgeVariant } from "@/components/techa/kit";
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
      <dt className="text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
        {label}
      </dt>
      <dd className="min-w-0 font-mono text-[12px]/[16px] tabular-nums text-neutral-900 dark:text-neutral-100">
        {children}
      </dd>
    </div>
  );
}

/** One connected-instance card (Teacha `Integrations2`) with status badges, last event, and actions. */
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
      <TBadge
        variant={toTBadgeVariant(statusBadgeVariantFor(item.status))}
        className="font-mono"
      >
        {statusLabel(item.status)}
      </TBadge>
      <TBadge
        variant={toTBadgeVariant(healthBadgeVariant(item.healthStatus))}
        className="font-mono"
      >
        {healthLabel(item.healthStatus)}
      </TBadge>
      <TBadge
        variant={toTBadgeVariant(deploymentBadgeVariant(item.deploymentType))}
        className="font-mono"
      >
        {deploymentTypeLabel(item.deploymentType)}
      </TBadge>
      {scopeNotice !== null ? (
        <TBadge
          variant="warning"
          className="font-mono"
          data-scope-state={currentScopeState}
        >
          {scopeBadgeLabel(scopes)}
        </TBadge>
      ) : null}
    </>
  );

  const meta = (
    <dl className="flex min-w-0 flex-wrap gap-x-5 gap-y-2 text-[12px]/[16px]">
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
              <TBadge key={scope} variant="outline" className="font-mono">
                {scope.trim()}
              </TBadge>
            ))}
          </span>
        )}
      </MetaItem>
      <MetaItem label="Last event">
        {lastEvent === null ? (
          "—"
        ) : (
          <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
            <TBadge
              variant={toTBadgeVariant(lastEventBadgeVariant(lastEvent))}
              className="font-mono"
            >
              {lastEventStatusLabel(lastEvent)}
            </TBadge>
            <Link
              href={failureDetailPath(lastEvent.failureId)}
              title={lastEvent.failureId}
              aria-label={`View failure ${lastEvent.failureId} (${lastEventStatusLabel(lastEvent)})`}
              className="min-w-0 rounded-[var(--rb-r-sm,6px)] break-all underline-offset-4 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))]"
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
      <TAlert
        variant={feedback.kind === "success" ? "success" : "error"}
        title={instanceFeedbackTitle(feedback.action, feedback.kind)}
      >
        <p className="text-pretty break-words">{feedback.message}</p>
        {rotatedSecret !== null ? (
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="text-[12px]/[16px] font-[450]">
              New webhook secret (shown once)
            </span>
            <code
              translate="no"
              className="block min-w-0 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 bg-white px-2 py-1.5 font-mono text-[12px]/[16px] break-all text-neutral-900 dark:border-neutral-100/8 dark:bg-neutral-900 dark:text-neutral-100"
            >
              {rotatedSecret}
            </code>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <TButton
                variant="outline"
                size="sm"
                className="w-full sm:w-auto"
                onClick={() => {
                  void copyRotatedSecret(rotatedSecret);
                }}
              >
                Copy secret
              </TButton>
              <span
                aria-live="polite"
                className="text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66"
              >
                {copiedSecret ? "Secret copied." : ""}
              </span>
            </div>
          </div>
        ) : null}
      </TAlert>
    );

  const rowActions = actions.map((action) => {
    const copy = instanceActionCopy(action);
    return {
      key: action,
      label: copy.label,
      tone: copy.rowVariant === "outline" ? ("outline" as const) : ("danger" as const),
      disabled: anyPending,
      onClick: () => onRequestAction(item, action),
    };
  });

  return (
    <Integrations2
      badges={badges}
      title={item.label.trim() === "" ? "Unnamed instance" : item.label}
      subtitle={item.baseUrl.trim() === "" ? "—" : item.baseUrl}
      scopeNotice={scopeNotice}
      meta={meta}
      feedback={feedbackNode}
      actions={rowActions}
      pendingLabel={
        pendingAction !== null
          ? instanceActionCopy(pendingAction).pendingLabel
          : null
      }
      emptyActionsMessage="This instance is disconnected. Rotate and disconnect actions are unavailable; connect it again to receive new failures."
      suppressActions={suppressActions}
      busy={pendingAction !== null}
    >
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
    </Integrations2>
  );
}
