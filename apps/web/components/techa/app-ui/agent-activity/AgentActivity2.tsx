"use client";

/**
 * agent-activity-2 — adapted for Kintsugi (source: @techa/app-ui AgentActivity2).
 * Techa run-control strip: strategy select, queue button, unavailable reason,
 * and inline success/error feedback.
 */
import type React from "react";
import { TAlert, TButton, TSelect } from "@/components/techa/kit";

export interface AgentActivity2Choice {
  value: string;
  label: string;
}

export interface AgentActivity2Feedback {
  tone: "success" | "error";
  title: string;
  message: string;
}

export default function AgentActivity2({
  strategy,
  choices,
  pending,
  queueable,
  unavailableReason,
  feedback,
  onStrategyChange,
  onQueue,
}: {
  strategy: string;
  choices: readonly AgentActivity2Choice[];
  pending: boolean;
  queueable: boolean;
  unavailableReason: string | null;
  feedback: AgentActivity2Feedback | null;
  onStrategyChange: (value: string) => void;
  onQueue: () => void;
}): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-end gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5 sm:max-w-56">
          <label
            htmlFor="replay-strategy"
            className="text-[13px]/[18px] font-normal text-neutral-900/80 dark:text-neutral-100/80"
          >
            Replay strategy
          </label>
          <TSelect
            id="replay-strategy"
            value={strategy}
            disabled={pending}
            onChange={(event) => onStrategyChange(event.target.value)}
          >
            {choices.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </TSelect>
        </div>
        <TButton
          size="sm"
          loading={pending}
          disabled={!queueable || pending}
          onClick={onQueue}
        >
          Queue replay
        </TButton>
      </div>
      {unavailableReason !== null ? (
        <p className="text-pretty text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
          {unavailableReason}
        </p>
      ) : null}
      {feedback !== null ? (
        <TAlert
          variant={feedback.tone}
          title={feedback.title}
        >
          {feedback.message}
        </TAlert>
      ) : null}
    </div>
  );
}
