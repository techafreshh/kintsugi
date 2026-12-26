"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";
import type React from "react";

/** Client theme provider for ReUI nova light + dark (class strategy, default dark). */
export function ThemeProvider({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="dark"
      enableSystem
      disableTransitionOnChange
    >
      {children}
    </NextThemesProvider>
  );
}
