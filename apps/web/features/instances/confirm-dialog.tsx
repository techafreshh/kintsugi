"use client";

import type React from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { instanceActionCopy } from "./actions";
import type { InstanceDialogTarget } from "./types";

export interface ConfirmInstanceDialogProps {
  target: InstanceDialogTarget | null;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Controlled coss Dialog confirmation for rotate-key and disconnect. Escape,
 * backdrop, and close presses are cancelled while a mutation is in flight.
 */
export function ConfirmInstanceDialog({
  target,
  pending,
  onCancel,
  onConfirm,
}: ConfirmInstanceDialogProps): React.ReactElement {
  const copy = target === null ? null : instanceActionCopy(target.action);

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open, details) => {
        if (open) return;
        if (pending) {
          details.cancel();
          return;
        }
        onCancel();
      }}
    >
      {target !== null && copy !== null ? (
        <DialogContent
          showCloseButton
          closeProps={{ disabled: pending }}
          className="min-w-0"
        >
          <DialogHeader>
            <DialogTitle className="text-balance text-lg">
              {copy.title}
            </DialogTitle>
            <DialogDescription className="text-pretty">
              {copy.description}
            </DialogDescription>
          </DialogHeader>
          <div className="flex min-w-0 flex-col gap-2 px-6 pb-4 text-xs text-muted-foreground">
            <p className="break-all font-mono text-xs text-foreground">
              {target.item.label.trim() === ""
                ? "Unnamed instance"
                : target.item.label}{" "}
              <span className="text-muted-foreground">{target.item.id}</span>
            </p>
            <p className="break-all font-mono text-xs">
              {target.item.baseUrl}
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
              variant={copy.dialogVariant}
              className="w-full sm:w-auto"
              loading={pending}
              disabled={pending}
              onClick={onConfirm}
            >
              {copy.confirmLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
