import type { Metadata, Viewport } from "next";
import type React from "react";
import { AppShell } from "@/components/app-shell";
import "./globals.css";

export const metadata: Metadata = {
  title: "Kintsugi — repair inbox",
  description:
    "Operator console for the Kintsugi self-repairing agent: failures, instances, audit, and reports.",
};

/** Matches DESIGN.md `--background` so browser chrome blends with the shell. */
export const viewport: Viewport = {
  colorScheme: "dark",
  themeColor: "#0a0c0f",
};

/** Thin root layout: owns html/body chrome and composes the app shell. */
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <html lang="en" className="dark">
      <body className="min-h-dvh bg-background font-sans text-foreground antialiased">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
