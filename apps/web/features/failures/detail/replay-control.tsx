"use client";

import type React from "react";
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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

  function handleStrategyChange(value: string | null): void {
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
          <label
            htmlFor="replay-strategy"
            className="text-xs font-medium text-foreground"
          >
            Replay strategy
          </label>
          <Select
            value={strategy}
            items={[...REPLAY_STRATEGY_CHOICES]}
            onValueChange={handleStrategyChange}
          >
            <SelectTrigger
              id="replay-strategy"
              className="min-w-0"
              disabled={pending}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {REPLAY_STRATEGY_CHOICES.map((choice) => (
                <SelectItem key={choice.value} value={choice.value}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
        <Button
          type="button"
          size="sm"
          loading={pending}
          disabled={!queueable || pending}
          onClick={() => void handleQueue()}
        >
          Queue replay
        </Button>
      </div>
      {unavailableReason !== null ? (
        <p className="text-pretty text-xs text-muted-foreground">
          {unavailableReason}
        </p>
      ) : null}
      {feedback !== null ? (
        <Alert variant={feedback.variant}>
          <AlertTitle>{feedback.title}</AlertTitle>
          <AlertDescription>{feedback.message}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
