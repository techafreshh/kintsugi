"use client";

import type React from "react";
import { ConfirmDialog } from "@/components/techa/reui/confirm-dialog";
import { instanceActionCopy } from "./actions";
import type { InstanceDialogTarget } from "./types";

export interface ConfirmInstanceDialogProps {
  target: InstanceDialogTarget | null;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Controlled ReUI confirmation for rotate-key and disconnect. Escape,
 * backdrop, and close presses are cancelled while a mutation is in flight.
 */
export function ConfirmInstanceDialog({
  target,
  pending,
  onCancel,
  onConfirm,
}: ConfirmInstanceDialogProps): React.ReactElement {
  const copy = target === null ? null : instanceActionCopy(target.action);
  const tone =
    copy === null
      ? "primary"
      : copy.dialogVariant === "default"
        ? "primary"
        : copy.dialogVariant === "outline"
          ? "outline"
          : "danger";
  const label =
    target === null
      ? ""
      : `${target.item.label.trim() === "" ? "Unnamed instance" : target.item.label} · ${target.item.baseUrl}`;

  return (
    <ConfirmDialog
      open={target !== null && copy !== null}
      title={copy?.title ?? "Confirm action"}
      description={copy?.description ?? ""}
      detailId={target?.item.id ?? null}
      detailLabel="Instance"
      note={label}
      confirmLabel={copy?.confirmLabel ?? "Confirm"}
      confirmTone={tone}
      pending={pending}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}
