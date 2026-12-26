"use client";

/**
 * app-dialog-2 — adapted for Kintsugi (source: @techa/app-ui AppDialog2).
 * Techa confirmation dialog: title, description, patch identity note, and
 * cancel/confirm footer actions in the shared modal.
 */
import type React from "react";
import { TButton, TDialog } from "@/components/techa/kit";

export default function AppDialog2({
  open,
  title,
  description,
  detailId,
  note,
  confirmLabel,
  confirmTone = "primary",
  pending,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  detailId?: string | null;
  note?: string;
  confirmLabel: string;
  confirmTone?: "primary" | "outline" | "danger";
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}): React.ReactElement | null {
  return (
    <TDialog
      open={open}
      onClose={() => {
        if (!pending) onCancel();
      }}
      title={title}
      description={description}
      footer={
        <>
          <TButton
            variant="outline"
            className="w-full sm:w-auto"
            disabled={pending}
            onClick={onCancel}
          >
            Cancel
          </TButton>
          <TButton
            variant={confirmTone === "danger" ? "outline" : confirmTone}
            className={
              confirmTone === "danger"
                ? "w-full !text-destructive-foreground sm:w-auto"
                : "w-full sm:w-auto"
            }
            loading={pending}
            disabled={pending}
            onClick={onConfirm}
          >
            {confirmLabel}
          </TButton>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-2 text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
        {detailId !== undefined && detailId !== null ? (
          <p className="font-mono break-all text-neutral-900 dark:text-neutral-100">
            Patch{" "}
            <span className="text-neutral-900/66 dark:text-neutral-100/66">
              {detailId}
            </span>
          </p>
        ) : null}
        <p className="text-pretty">
          {note ?? "This action is recorded in the audit trail."}
        </p>
      </div>
    </TDialog>
  );
}
