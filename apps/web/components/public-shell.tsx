import type React from "react";
import Navigation12 from "@/components/techa/blocks/navigation/Navigation12";
import Footer14 from "@/components/techa/blocks/footer/Footer14";

/**
 * Public page chrome (adapted from Techa blocks `Navigation12` + `Footer14`):
 * skip link, sticky public header with the single `Public` nav, a centered
 * `main` landmark, and the public footer. No auth shell or tenant providers.
 */
export function PublicShell({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex min-h-dvh w-full min-w-0 flex-col bg-neutral-950 text-neutral-900 dark:text-neutral-100">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-[var(--rb-r-sm,6px)] focus:bg-neutral-100 focus:px-3 focus:py-2 focus:text-[14px]/[16px] focus:font-[450] focus:text-neutral-900 focus:outline-none"
      >
        Skip to main content
      </a>
      <Navigation12 />
      <main
        id="main-content"
        className="mx-auto w-full min-w-0 max-w-[1400px] flex-1 px-4 py-6 sm:px-6 md:py-10 lg:px-8"
      >
        {children}
      </main>
      <Footer14 />
    </div>
  );
}
