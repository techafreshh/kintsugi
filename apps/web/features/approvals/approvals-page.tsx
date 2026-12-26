"use client";

import { useSearchParams } from "next/navigation";
import type React from "react";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Badge,
  ButtonLink,
  PageHeader,
} from "@/components/techa/reui/kit";
import { useAuth } from "@/features/auth";
import { FAILURES_LIST_PATH } from "@/features/failures/list/paths";
import {
  APPROVALS_PATH,
  approvalActionDisabledReason,
  parseSelectedPatchId,
} from "./actions";
import { ApprovalRow } from "./approval-row";
import {
  ApprovalsEmptyState,
  ApprovalsErrorState,
  ApprovalsLoadingState,
} from "./approval-states";
import { fetchApprovals, performApprovalAction } from "./client";
import { ConfirmApprovalDialog } from "./confirm-dialog";
import {
  applyApprovalFailure,
  applyApprovalSuccess,
  clearApprovalFeedback,
  filterApprovalQueueByPatch,
  setApprovalFeedback,
  visibleApprovalQueue,
} from "./queue";
import type {
  ApprovalAction,
  ApprovalDialogTarget,
  ApprovalQueueItem,
  ApprovalRowFeedback,
} from "./types";

const NO_ITEMS: readonly ApprovalQueueItem[] = [];

type ApprovalsLoadState =
  | { status: "loading" }
  | { status: "ready"; items: ApprovalQueueItem[] }
  | { status: "error"; message: string };

/**
 * `/app/approvals` client screen (Teacha `AgentApproval3`): fetches the
 * approvals list once, derives the visible queue and `?patch=` selection from
 * the URL, confirms row actions in a dialog, updates rows in place from
 * mutation responses, and shows row-level conflict/error alerts.
 */
function ApprovalsScreen(): React.ReactElement {
  const { auth } = useAuth();
  const role = auth?.role ?? null;
  const searchParams = useSearchParams();
  const selectedPatchId = parseSelectedPatchId(searchParams.toString());
  const [state, setState] = useState<ApprovalsLoadState>({ status: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [feedback, setFeedback] = useState<
    Record<string, ApprovalRowFeedback>
  >({});
  const [dialogTarget, setDialogTarget] = useState<ApprovalDialogTarget | null>(
    null,
  );
  const [pending, setPending] = useState<{
    patchId: string;
    action: ApprovalAction;
  } | null>(null);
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
    void fetchApprovals().then((result) => {
      if (requestRef.current !== requestId) return;
      if (result.ok) {
        setState({ status: "ready", items: result.items });
        return;
      }
      setState({ status: "error", message: result.message });
    });
    return () => {
      if (requestRef.current === requestId) requestRef.current += 1;
    };
  }, [reloadKey]);

  const fullVisibleItems = useMemo(
    () =>
      state.status === "ready"
        ? visibleApprovalQueue(state.items)
        : NO_ITEMS,
    [state],
  );
  const hasSelectedPatch =
    selectedPatchId !== null &&
    fullVisibleItems.some((item) => item.id === selectedPatchId);
  const visibleItems = useMemo(
    () =>
      filterApprovalQueueByPatch(
        fullVisibleItems,
        hasSelectedPatch ? selectedPatchId : null,
      ),
    [fullVisibleItems, hasSelectedPatch, selectedPatchId],
  );
  const showMissingSelectedPatch =
    selectedPatchId !== null &&
    state.status === "ready" &&
    !hasSelectedPatch &&
    visibleItems.length > 0;

  const handleRetry = useCallback((): void => {
    setFeedback({});
    setReloadKey((value) => value + 1);
  }, []);

  const handleRequestAction = useCallback(
    (item: ApprovalQueueItem, action: ApprovalAction): void => {
      if (pendingRef.current) return;
      if (approvalActionDisabledReason(item, action, role) !== null) return;
      setFeedback((previous) => clearApprovalFeedback(previous, item.id));
      setDialogTarget({ item, action });
    },
    [role],
  );

  const handleCancel = useCallback((): void => {
    if (pendingRef.current) return;
    setDialogTarget(null);
  }, []);

  const handleConfirm = useCallback(async (): Promise<void> => {
    const target = dialogTarget;
    if (target === null || pendingRef.current) return;
    pendingRef.current = true;
    setPending({ patchId: target.item.id, action: target.action });
    setFeedback((previous) =>
      clearApprovalFeedback(previous, target.item.id),
    );
    const result = await performApprovalAction(
      target.item.id,
      target.action,
    );
    pendingRef.current = false;
    if (!aliveRef.current) return;
    setPending(null);
    setDialogTarget(null);
    if (result.ok) {
      setState((previous) =>
        previous.status === "ready"
          ? {
              status: "ready",
              items: applyApprovalSuccess(
                previous.items,
                target.item.id,
                target.action,
                { item: result.item, status: result.status },
              ),
            }
          : previous,
      );
      setFeedback((previous) =>
        clearApprovalFeedback(previous, target.item.id),
      );
      return;
    }
    setState((previous) =>
      previous.status === "ready"
        ? {
            status: "ready",
            items: applyApprovalFailure(previous.items),
          }
        : previous,
    );
    setFeedback((previous) =>
      setApprovalFeedback(previous, {
        patchId: target.item.id,
        action: target.action,
        kind: result.error === "conflict" ? "conflict" : "error",
        message: result.message,
      }),
    );
  }, [dialogTarget]);

  const notices =
    state.status === "ready" &&
    visibleItems.length > 0 &&
    (hasSelectedPatch && selectedPatchId !== null ? (
      <div
        role="status"
        className="bg-muted/30 border-border flex min-w-0 flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs text-muted-foreground"
      >
        <span className="min-w-0 break-all">
          Showing patch{" "}
          <span className="text-foreground font-mono">{selectedPatchId}</span>
        </span>
        <ButtonLink href={APPROVALS_PATH} variant="outline" size="sm">
          Show all patches
        </ButtonLink>
      </div>
    ) : showMissingSelectedPatch ? (
      <div
        role="status"
        className="bg-muted/30 border-border flex min-w-0 flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs text-muted-foreground"
      >
        <span className="min-w-0 break-all">
          Requested patch{" "}
          <span className="text-foreground font-mono">{selectedPatchId}</span>{" "}
          is not in the current queue. Showing all visible patches.
        </span>
        <ButtonLink href={APPROVALS_PATH} variant="outline" size="sm">
          Show all patches
        </ButtonLink>
      </div>
    ) : null);

  const queueBody =
    state.status === "loading" ? (
      <ApprovalsLoadingState />
    ) : state.status === "error" ? (
      <ApprovalsErrorState message={state.message} onRetry={handleRetry} />
    ) : visibleItems.length === 0 ? (
      <ApprovalsEmptyState />
    ) : (
      visibleItems.map((item) => (
        <ApprovalRow
          key={item.id}
          item={item}
          pendingAction={pending?.patchId === item.id ? pending.action : null}
          anyPending={pending !== null}
          role={role}
          feedback={feedback[item.id] ?? null}
          selected={hasSelectedPatch && item.id === selectedPatchId}
          onRequestAction={handleRequestAction}
        />
      ))
    );

  return (
    <>
      <div className="flex min-w-0 flex-col gap-4">
        <PageHeader
          title="Approvals"
          description="Review the diagnosis, evidence, side-by-side diff, and replay report for each patch before approving, rolling back, or sending it back for changes."
          badge={
            state.status === "ready" ? (
              <Badge variant="outline" className="font-mono">
                {`${visibleItems.length} patches`}
              </Badge>
            ) : undefined
          }
          actions={
            <ButtonLink
              href={FAILURES_LIST_PATH}
              variant="ghost"
              size="sm"
            >
              Back to failures
            </ButtonLink>
          }
        />
        {notices}
        {state.status === "ready" && visibleItems.length > 0 ? (
          <section
            aria-label="Approvals queue"
            className="flex min-w-0 flex-col gap-3"
          >
            {queueBody}
          </section>
        ) : (
          queueBody
        )}
      </div>

      <ConfirmApprovalDialog
        target={dialogTarget}
        pending={pending !== null}
        onCancel={handleCancel}
        onConfirm={() => {
          void handleConfirm();
        }}
      />
    </>
  );
}

/**
 * `/app/approvals` feature screen wrapped in Suspense because the static
 * export requires a boundary around `useSearchParams`.
 */
export function ApprovalsPage(): React.ReactElement {
  return (
    <Suspense fallback={<ApprovalsLoadingState />}>
      <ApprovalsScreen />
    </Suspense>
  );
}
