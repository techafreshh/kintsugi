"use client";

/**
 * settings-form-1 — adapted for Kintsugi (source: @techa/app-ui SettingsForm1).
 * Techa settings page canvas: heading, description, and the section slot.
 */
import type React from "react";

export default function SettingsForm1({
  description,
  children,
}: {
  description: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <header className="flex min-w-0 flex-col gap-1">
        <h1 className="text-balance text-[24px]/[30px] font-[450] tracking-[-0.02em] text-neutral-900 dark:text-neutral-100 sm:text-[28px]/[34px]">
          Settings
        </h1>
        <p className="max-w-2xl text-pretty text-[14px]/[20px] text-neutral-900/66 dark:text-neutral-100/66">
          {description}
        </p>
      </header>
      {children}
    </div>
  );
}
