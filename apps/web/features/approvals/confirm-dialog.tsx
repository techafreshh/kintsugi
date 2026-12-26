"use client";

import type React from "react";
import { ConfirmDialog } from "@/components/techa/reui/confirm-dialog";
import { approvalActionCopy } from "./actions";
import type { ApprovalDialogTarget } from "./types";

export interface ConfirmApprovalDialogProps {
  target: ApprovalDialogTarget | null;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Controlled ReUI confirmation surface for approval actions. Escape,
 * backdrop, and close presses are cancelled while a mutation is in flight.
 */
export function ConfirmApprovalDialog({
  target,
  pending,
  onCancel,
  onConfirm,
}: ConfirmApprovalDialogProps): React.ReactElement {
  const copy = target === null ? null : approvalActionCopy(target.action);
  const tone =
    copy === null
      ? "primary"
      : copy.dialogVariant === "default"
        ? "primary"
        : copy.dialogVariant === "outline"
          ? "outline"
          : "danger";

  return (
    <ConfirmDialog
      open={target !== null && copy !== null}
      title={copy?.title ?? "Confirm action"}
      description={copy?.description ?? ""}
      detailId={target?.item.id ?? null}
      detailLabel="Patch"
      note="This action is recorded in the audit trail."
      confirmLabel={copy?.confirmLabel ?? "Confirm"}
      confirmTone={tone}
      pending={pending}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}
