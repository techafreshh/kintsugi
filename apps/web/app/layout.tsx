import type { Metadata, Viewport } from "next";
import type React from "react";
import { ThemeProvider } from "@/components/techa/reui/theme-provider";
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

/** ReUI nova light + dark theme; the default dark class is applied by next-themes. */
export const viewport: Viewport = {
  colorScheme: "dark light",
};

/**
 * Thin root layout: owns html/body chrome, theme provider, and metadata only.
 * The authenticated app shell lives in `(app)/layout.tsx`; `/login` renders
 * without the rail.
 */
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-dvh bg-background font-sans text-foreground antialiased">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
