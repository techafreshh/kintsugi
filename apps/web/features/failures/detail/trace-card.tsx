import type React from "react";
import AiUsage7 from "@/components/techa/app-ui/ai-usage/AiUsage7";
import { formatTimestamp } from "@/features/failures/format";
import { formatDuration, formatJsonValue } from "./format";
import type { FailureDetailTrace } from "./types";

/** LLM trace card (Teacha `AiUsage7` request-log detail rows). */
export function TraceCard({
  traces,
}: {
  traces: readonly FailureDetailTrace[];
}): React.ReactElement {
  return (
    <AiUsage7
      traces={traces.map((trace, index) => ({
        key: `${trace.id}-${index}`,
        id: trace.id,
        stage: trace.stage,
        model: trace.model,
        mode: trace.mode,
        createdText: formatTimestamp(trace.createdAt),
        createdAt: trace.createdAt ?? undefined,
        durationText: formatDuration(trace.durationMs),
        tokensIn: trace.tokensIn,
        tokensOut: trace.tokensOut,
        cost: String(trace.cost),
        error: trace.error,
        parsedVerdictText:
          trace.parsedVerdict !== null && trace.parsedVerdict !== undefined
            ? formatJsonValue(trace.parsedVerdict)
            : null,
        prompt: trace.prompt,
        response: trace.response,
      }))}
    />
  );
}
