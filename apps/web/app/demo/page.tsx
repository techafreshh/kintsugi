import type { Metadata } from "next";
import type React from "react";
import { DemoPage } from "@/features/demo";

export const metadata: Metadata = {
  title: "Kintsugi — public demo",
  description:
    "Explore sample Kintsugi failures, diagnoses, patches, and replay reports from a seeded demo workspace.",
};

/** Route `/demo`: thin composition of the public read-only demo screen. */
export default function Page(): React.ReactElement {
  return <DemoPage />;
}
