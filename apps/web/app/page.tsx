import type { Metadata } from "next";
import type React from "react";
import { LandingPage } from "@/features/marketing";

export const metadata: Metadata = {
  title: "Kintsugi Cloud — self-repairing agent for n8n",
  description:
    "Kintsugi Cloud captures n8n failures, diagnoses root causes, verifies minimal patches by replay, and gates risky changes through approval and audit.",
};

/** Route `/`: thin composition of the public Kintsugi Cloud landing page. */
export default function Page(): React.ReactElement {
  return <LandingPage />;
}
