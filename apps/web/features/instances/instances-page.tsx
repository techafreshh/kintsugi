"use client";

import type React from "react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  disconnectInstance,
  fetchInstances,
  fetchLastEvents,
  rotateInstanceKey,
} from "./client";
import { ConfirmInstanceDialog } from "./confirm-dialog";
import { InstanceRow } from "./instance-row";
import {
  InstancesEmptyState,
  InstancesErrorState,
  InstancesLoadingState,
} from "./instances-states";
import { instanceCountLabel } from "./actions";
import { OnboardingDialog } from "./onboarding-dialog";
import {
  applyDisconnectSuccess,
  applyInstanceUpdated,
  clearRowFeedback,
  setRowFeedback,
} from "./state";
import type {
  InstanceAction,
  InstanceDialogTarget,
  InstanceItem,
  InstanceLastEvent,
  InstanceRowFeedback,
} from "./types";

type InstancesLoadState =
  | { status: "loading" }
  | { status: "ready"; items: InstanceItem[] }
  | { status: "error"; message: string };

/**
 * `/app/instances` (and `/instances`) client screen: loads instances plus
 * best-effort last failures, composes the onboarding wizard and confirm
 * dialogs, and applies rotate/disconnect results in place.
 */
export function InstancesPage(): React.ReactElement {
  const [state, setState] = useState<InstancesLoadState>({ status: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [lastEvents, setLastEvents] = useState<
    Record<string, InstanceLastEvent>
  >({});
  const [feedback, setFeedback] = useState<
    Record<string, InstanceRowFeedback>
  >({});
  const [dialogTarget, setDialogTarget] = useState<InstanceDialogTarget | null>(
    null,
  );
  const [pending, setPending] = useState<{
    instanceId: string;
    action: InstanceAction;
  } | null>(null);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const requestRef = useRef(0);
  const aliveRef = useRef(true);
  const pendingRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setState({ status: "loading" });
    void fetchInstances().then((result) => {
      if (requestRef.current !== requestId) return;
      if (result.ok) {
        setState({ status: "ready", items: result.instances });
        return;
      }
      setState({ status: "error", message: result.message });
    });
    void fetchLastEvents().then((result) => {
      if (requestRef.current !== requestId) return;
      if (result.ok) setLastEvents(result.events);
    });
    return () => {
      if (requestRef.current === requestId) requestRef.current += 1;
    };
  }, [reloadKey]);

  const handleRetry = useCallback((): void => {
    setFeedback({});
    setReloadKey((value) => value + 1);
  }, []);

  const handleRequestAction = useCallback(
    (item: InstanceItem, action: InstanceAction): void => {
      if (pendingRef.current || onboardingOpen) return;
      setFeedback((previous) => clearRowFeedback(previous, item.id));
      setDialogTarget({ action, item });
    },
    [onboardingOpen],
  );

  const handleCancel = useCallback((): void => {
    if (pendingRef.current) return;
    setDialogTarget(null);
  }, []);

  const handleConfirm = useCallback(async (): Promise<void> => {
    const target = dialogTarget;
    if (target === null || pendingRef.current) return;
    pendingRef.current = true;
    setPending({ instanceId: target.item.id, action: target.action });
    setFeedback((previous) => clearRowFeedback(previous, target.item.id));

    function finish(): boolean {
      pendingRef.current = false;
      if (!aliveRef.current) return false;
      setPending(null);
      setDialogTarget(null);
      return true;
    }

    if (target.action === "rotate") {
      const result = await rotateInstanceKey(target.item.id);
      if (!finish()) return;
      if (!result.ok) {
        setFeedback((previous) =>
          setRowFeedback(previous, {
            instanceId: target.item.id,
            action: "rotate",
            kind: "error",
            message: result.message,
            webhookSecret: null,
          }),
        );
        return;
      }
      setState((previous) =>
        previous.status === "ready"
          ? {
              status: "ready",
              items: applyInstanceUpdated(previous.items, result.item),
            }
          : previous,
      );
      setFeedback((previous) =>
        setRowFeedback(previous, {
          instanceId: target.item.id,
          action: "rotate",
          kind: "success",
          message:
            "The API key was re-encrypted and a new webhook secret was issued. Share the secret once, then update the Error Workflow.",
          webhookSecret: result.webhookSecret,
        }),
      );
      return;
    }

    const result = await disconnectInstance(target.item.id);
    if (!finish()) return;
    if (!result.ok) {
      setFeedback((previous) =>
        setRowFeedback(previous, {
          instanceId: target.item.id,
          action: "disconnect",
          kind: "error",
          message: result.message,
          webhookSecret: null,
        }),
      );
      return;
    }
    setState((previous) =>
      previous.status === "ready"
        ? {
            status: "ready",
            items: applyDisconnectSuccess(
              previous.items,
              target.item.id,
              result.status,
            ),
          }
        : previous,
    );
    setFeedback((previous) =>
      setRowFeedback(previous, {
        instanceId: target.item.id,
        action: "disconnect",
        kind: "success",
        message:
          "The instance was disconnected and its hook token is revoked. It stays listed with status disconnected.",
        webhookSecret: null,
      }),
    );
  }, [dialogTarget]);

  const handleInstanceCreated = useCallback((item: InstanceItem): void => {
    setFeedback((previous) => clearRowFeedback(previous, item.id));
    setState((previous) =>
      previous.status === "ready"
        ? {
            status: "ready",
            items: applyInstanceUpdated(previous.items, item),
          }
        : { status: "ready", items: [item] },
    );
  }, []);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <header className="flex min-w-0 flex-col gap-1.5">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h1 className="text-balance text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
              Instances
            </h1>
            {state.status === "ready" ? (
              <Badge
                variant="outline"
                size="sm"
                className="font-mono tabular-nums"
              >
                {instanceCountLabel(state.items.length)}
              </Badge>
            ) : null}
          </div>
          <Button
            className="w-full sm:w-auto"
            onClick={() => setOnboardingOpen(true)}
          >
            Add instance
          </Button>
        </div>
        <p className="max-w-2xl text-pretty text-sm text-muted-foreground">
          Connect n8n instances, install the prebuilt Error Workflow, and keep
          webhook credentials and health status current.
        </p>
      </header>

      {state.status === "loading" ? (
        <InstancesLoadingState />
      ) : state.status === "error" ? (
        <InstancesErrorState message={state.message} onRetry={handleRetry} />
      ) : state.items.length === 0 ? (
        <InstancesEmptyState />
      ) : (
        <section
          aria-label="Connected instances"
          className="flex min-w-0 flex-col gap-3"
        >
          {state.items.map((item) => (
            <InstanceRow
              key={item.id}
              item={item}
              lastEvent={lastEvents[item.id] ?? null}
              feedback={feedback[item.id] ?? null}
              pendingAction={
                pending?.instanceId === item.id ? pending.action : null
              }
              anyPending={pending !== null}
              suppressActions={onboardingOpen}
              onRequestAction={handleRequestAction}
            />
          ))}
        </section>
      )}

      <OnboardingDialog
        open={onboardingOpen}
        onOpenChange={setOnboardingOpen}
        onCreated={handleInstanceCreated}
      />
      <ConfirmInstanceDialog
        target={dialogTarget}
        pending={pending !== null}
        onCancel={handleCancel}
        onConfirm={() => {
          void handleConfirm();
        }}
      />
    </div>
  );
}
