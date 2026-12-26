"use client";

import type React from "react";
import AppDialog2 from "@/components/techa/app-ui/app-dialog/AppDialog2";
import { approvalActionCopy } from "./actions";
import type { ApprovalDialogTarget } from "./types";

export interface ConfirmApprovalDialogProps {
  target: ApprovalDialogTarget | null;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Controlled Techa `AppDialog2` confirmation surface. Escape, backdrop, and
 * close presses are cancelled while a mutation is in flight.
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
    <AppDialog2
      open={target !== null && copy !== null}
      title={copy?.title ?? "Confirm action"}
      description={copy?.description ?? ""}
      detailId={target?.item.id ?? null}
      note="This action is recorded in the audit trail."
      confirmLabel={copy?.confirmLabel ?? "Confirm"}
      confirmTone={tone}
      pending={pending}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}
