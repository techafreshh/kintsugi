"use client";

import type React from "react";
import { useState } from "react";
import {
  Button,
  Callout,
  Label,
  SelectField,
  Spinner,
} from "@/components/techa/reui/kit";
import { queueReplay } from "./client";
import {
  REPLAY_STRATEGY_CHOICES,
  isReplayQueueable,
  replayQueueUnavailableReason,
  replayStrategyLabel,
  type ReplayQueueStrategy,
} from "./replay-actions";
import type { FailureDetailPatch } from "./types";

export interface ReplayQueueControlProps {
  patch: FailureDetailPatch | null;
  onQueued?: (result: { replayId: string; runnerType: string | null }) => void;
}

interface QueueFeedback {
  variant: "success" | "error";
  title: string;
  message: string;
}

/** Queues one runner/test-run replay for the latest patch and reports errors. */
export function ReplayQueueControl({
  patch,
  onQueued,
}: ReplayQueueControlProps): React.ReactElement {
  const [strategy, setStrategy] = useState<ReplayQueueStrategy>("runner");
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<QueueFeedback | null>(null);
  const queueable = isReplayQueueable(patch);
  const unavailableReason = replayQueueUnavailableReason(patch);

  function handleStrategyChange(value: string): void {
    if (value === "runner" || value === "test-run") setStrategy(value);
  }

  async function handleQueue(): Promise<void> {
    if (patch === null || !queueable || pending) return;
    setPending(true);
    setFeedback(null);
    const result = await queueReplay(patch.id, strategy);
    setPending(false);
    if (!result.ok) {
      setFeedback({
        variant: "error",
        title: "Replay not queued",
        message: result.message,
      });
      return;
    }
    setFeedback({
      variant: "success",
      title: "Replay queued",
      message: `Queued a ${replayStrategyLabel(strategy)} replay (${result.replayId}). This report refreshes when the run finishes.`,
    });
    onQueued?.({ replayId: result.replayId, runnerType: result.runnerType });
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-end gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5 sm:max-w-56">
          <Label htmlFor="replay-strategy" className="text-xs font-medium">
            Replay strategy
          </Label>
          <SelectField
            id="replay-strategy"
            value={strategy}
            disabled={pending}
            options={REPLAY_STRATEGY_CHOICES.map((choice) => ({
              value: choice.value,
              label: choice.label,
            }))}
            onValueChange={handleStrategyChange}
          />
        </div>
        <Button
          size="sm"
          disabled={!queueable || pending}
          aria-busy={pending || undefined}
          onClick={() => {
            void handleQueue();
          }}
        >
          {pending ? <Spinner className="size-3.5" /> : null}
          Queue replay
        </Button>
      </div>
      {unavailableReason !== null ? (
        <p className="text-muted-foreground text-pretty text-xs">
          {unavailableReason}
        </p>
      ) : null}
      {feedback !== null ? (
        <Callout variant={feedback.variant} title={feedback.title}>
          {feedback.message}
        </Callout>
      ) : null}
    </div>
  );
}
