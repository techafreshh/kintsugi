import type React from "react";
import { Badge, badgeVariant } from "@/components/techa/reui/kit";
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
        className="bg-muted/20 border-border flex min-w-0 flex-col gap-1 rounded-lg border p-3"
      >
        <h3 className="text-foreground text-sm font-semibold">
          Validation result
        </h3>
        <p className="text-muted-foreground text-pretty text-sm">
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
      className="bg-muted/20 border-border flex min-w-0 flex-col gap-2 rounded-lg border p-3"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h3 className="text-foreground text-sm font-semibold">
          Validation result
        </h3>
        <Badge
          variant={badgeVariant(validationBadgeVariant(validation.valid))}
          size="sm"
          className="font-mono"
        >
          {validationStatusLabel(validation.valid)}
        </Badge>
        <span className="text-muted-foreground font-mono text-xs tabular-nums">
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
              variant={badgeVariant(check.passed ? "success" : "error")}
              size="sm"
              className="font-mono"
            >
              {check.passed ? "passed" : "failed"}
            </Badge>
            <span className="text-foreground min-w-0 text-sm break-words">
              {validationCheckLabel(check.name)}
            </span>
            {check.detail !== null ? (
              <span className="text-muted-foreground min-w-0 font-mono text-xs break-words">
                {check.detail}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {validation.reason !== null ? (
        <p className="text-muted-foreground min-w-0 text-xs break-words">
          Reason:{" "}
          <span className="text-foreground font-mono">{validation.reason}</span>
        </p>
      ) : null}
      {validation.error !== null ? (
        <p className="text-destructive-foreground min-w-0 text-pretty text-sm break-words whitespace-pre-wrap">
          {validation.error}
        </p>
      ) : null}
      {extraErrors.length > 0 ? (
        <ul className="text-destructive-foreground flex min-w-0 list-disc flex-col gap-1 pl-4 text-sm">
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
