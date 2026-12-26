"use client";

import type React from "react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Spinner,
} from "@/components/techa/reui/kit";

/**
 * Controlled confirmation dialog adapted from ReUI `Dialog2`. Escape,
 * backdrop, and close presses are cancelled while a mutation is in flight.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  detailId,
  detailLabel = "Patch",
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
  detailLabel?: string;
  note?: string;
  confirmLabel: string;
  confirmTone?: "primary" | "outline" | "danger";
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}): React.ReactElement {
  const confirmVariant =
    confirmTone === "danger"
      ? "destructive"
      : confirmTone === "outline"
        ? "outline"
        : "default";
  return (
    <Dialog
      open={open}
      onOpenChange={(next: boolean) => {
        if (!next && !pending) onCancel();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="text-muted-foreground flex min-w-0 flex-col gap-2 text-xs">
          {detailId !== undefined && detailId !== null ? (
            <p className="font-mono break-all">
              {detailLabel}{" "}
              <span className="text-muted-foreground">{detailId}</span>
            </p>
          ) : null}
          <p className="text-pretty">
            {note ?? "This action is recorded in the audit trail."}
          </p>
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            className="w-full sm:w-auto"
            disabled={pending}
            onClick={onCancel}
          >
            Cancel
          </Button>
          <Button
            variant={confirmVariant}
            className="w-full sm:w-auto"
            disabled={pending}
            aria-busy={pending || undefined}
            onClick={onConfirm}
          >
            {pending ? <Spinner className="size-3.5" /> : null}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
