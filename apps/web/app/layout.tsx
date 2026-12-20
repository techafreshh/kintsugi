import type { Metadata, Viewport } from "next";
import type React from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Kintsugi — repair inbox",
  // Canonical lowercase product token (CLI/package/runtime name) — display
  // brand stays "Kintsugi" per DESIGN.md; exported HTML carries it as
  // <meta name="application-name" content="kintsugi">.
  applicationName: "kintsugi",
  description:
    "Operator console for the Kintsugi self-repairing agent: failures, instances, audit, and reports.",
};

/** Matches DESIGN.md `--background` so browser chrome blends with the shell. */
export const viewport: Viewport = {
  colorScheme: "dark",
  themeColor: "#0a0c0f",
};

/**
 * Thin root layout: owns html/body chrome and metadata only. The authenticated
 * app shell lives in `(app)/layout.tsx`; `/login` renders without the rail.
 */
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <html lang="en" className="dark">
      <body className="min-h-dvh bg-background font-sans text-foreground antialiased">
        {children}
      </body>
    </html>
  );
}
