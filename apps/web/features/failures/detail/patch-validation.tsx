import type React from "react";
import { Badge } from "@/components/ui/badge";
import {
  validationBadgeVariant,
  validationCheckLabel,
  validationChecksSummary,
  validationStatusLabel,
} from "./format";
import type { FailureDetailPatchValidation } from "./types";

/**
 * Read-only patch validation result (issue #517): semantic Valid/Invalid
 * badge, checks-passed count, per-check rows, and reason/error text. Reused by
 * the failure detail patch card and the approvals review surface.
 */
export function PatchValidationResult({
  validation,
}: {
  validation?: FailureDetailPatchValidation | null;
}): React.ReactElement {
  if (validation === undefined || validation === null) {
    return (
      <section
        aria-label="Validation result"
        data-slot="patch-validation"
        className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-muted/20 p-3"
      >
        <h3 className="text-sm font-semibold text-foreground">
          Validation result
        </h3>
        <p className="text-pretty text-sm text-muted-foreground">
          No validation result was recorded for this patch.
        </p>
      </section>
    );
  }
  const extraErrors = validation.errors.filter(
    (entry) => entry !== validation.error && entry !== validation.reason,
  );
  return (
    <section
      aria-label="Validation result"
      data-slot="patch-validation"
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-muted/20 p-3"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-foreground">
          Validation result
        </h3>
        <Badge
          variant={validationBadgeVariant(validation.valid)}
          size="sm"
          className="font-mono"
        >
          {validationStatusLabel(validation.valid)}
        </Badge>
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {validationChecksSummary(validation)}
        </span>
      </div>
      <ul className="flex min-w-0 flex-col gap-1.5">
        {validation.checks.map((check) => (
          <li
            key={check.name}
            className="flex min-w-0 flex-wrap items-center gap-2"
          >
            <Badge
              variant={check.passed ? "success" : "error"}
              size="sm"
              className="font-mono"
            >
              {check.passed ? "passed" : "failed"}
            </Badge>
            <span className="min-w-0 break-words text-sm text-foreground">
              {validationCheckLabel(check.name)}
            </span>
            {check.detail !== null ? (
              <span className="min-w-0 break-words font-mono text-xs text-muted-foreground">
                {check.detail}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {validation.reason !== null ? (
        <p className="min-w-0 break-words text-xs text-muted-foreground">
          Reason:{" "}
          <span className="font-mono text-foreground">
            {validation.reason}
          </span>
        </p>
      ) : null}
      {validation.error !== null ? (
        <p className="min-w-0 whitespace-pre-wrap break-words text-pretty text-sm text-destructive-foreground">
          {validation.error}
        </p>
      ) : null}
      {extraErrors.length > 0 ? (
        <ul className="flex min-w-0 list-disc flex-col gap-1 pl-4 text-sm text-destructive-foreground">
          {extraErrors.map((entry) => (
            <li key={entry} className="min-w-0 break-words">
              {entry}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
