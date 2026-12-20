import type { Metadata } from "next";
import type React from "react";
import { DocsPage } from "@/features/docs";

export const metadata: Metadata = {
  title: "Kintsugi Cloud docs — quickstart",
  description:
    "Quickstart for Kintsugi Cloud: create an n8n API key, onboard an instance, import the Error Workflow, send a test failure, and verify the connection.",
};

/** Route `/docs`: thin composition of the public docs quickstart screen. */
export default function Page(): React.ReactElement {
  return <DocsPage />;
}
