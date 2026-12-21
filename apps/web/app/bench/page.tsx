import type { Metadata } from "next";
import type React from "react";
import { BenchPage } from "@/features/bench";

export const metadata: Metadata = {
  title: "WorkflowBench v0 — public Kintsugi benchmark",
  description:
    "Public WorkflowBench v0 leaderboard for the Kintsugi repair pipeline: repair success, safety, model cost, and latency over the versioned golden dataset.",
};

/** Route `/bench`: thin composition of the public WorkflowBench v0 screen. */
export default function Page(): React.ReactElement {
  return <BenchPage />;
}
