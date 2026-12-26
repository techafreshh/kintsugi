"use client";

import type React from "react";
import { useState } from "react";
import AgentActivity2 from "@/components/techa/app-ui/agent-activity/AgentActivity2";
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

/** Queues one runner/test-run replay for the latest patch and reports errors (Teacha `AgentActivity2`). */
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
    <AgentActivity2
      strategy={strategy}
      choices={[...REPLAY_STRATEGY_CHOICES]}
      pending={pending}
      queueable={queueable}
      unavailableReason={unavailableReason}
      feedback={
        feedback === null
          ? null
          : {
              tone: feedback.variant,
              title: feedback.title,
              message: feedback.message,
            }
      }
      onStrategyChange={handleStrategyChange}
      onQueue={() => void handleQueue()}
    />
  );
}
