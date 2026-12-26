"use client";

import type React from "react";
import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { Button } from "@/components/techa/reui-blocks/shared/ui/button.js";
import { IconPlaceholder } from "@/components/techa/reui-blocks/shared/app/icon-placeholder.js";

/** Light/dark switch backed by next-themes and ReUI's button/icon primitives. */
export function ThemeToggle({
  className,
}: {
  className?: string;
}): React.ReactElement {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const dark = mounted ? resolvedTheme !== "light" : true;
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label="Toggle theme"
      title={dark ? "Switch to light theme" : "Switch to dark theme"}
      onClick={() => setTheme(dark ? "light" : "dark")}
      className={className}
    >
      <IconPlaceholder
        lucide={dark ? "SunIcon" : "MoonIcon"}
        className="size-4"
        aria-hidden="true"
      />
    </Button>
  );
}
