/** Primary navigation contract (issue #84): exact labels and order. */
export interface NavItem {
  label: string;
  href: string;
  description: string;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { label: "Overview", href: "/", description: "Failure inbox and repair activity" },
  { label: "Failures", href: "/failures", description: "Open failure queue" },
  { label: "Instances", href: "/instances", description: "Connected n8n instances" },
  { label: "Audit", href: "/audit", description: "Every automated decision" },
  { label: "Reports", href: "/reports", description: "Weekly health summaries" },
  { label: "Settings", href: "/settings", description: "Workspace configuration" },
];

/** `/app` lands on the inbox-first Overview, matching the `/` nav entry. */
export function isActiveNavPath(
  href: string,
  pathname: string | null | undefined,
): boolean {
  const path = pathname ?? "";
  if (href === "/") {
    return path === "/" || path === "/app" || path === "/app/";
  }
  if (href === "/failures") {
    return (
      path === "/failures" ||
      path.startsWith("/failures/") ||
      path === "/app/failures" ||
      path.startsWith("/app/failures/")
    );
  }
  if (href === "/instances") {
    return (
      path === "/instances" ||
      path.startsWith("/instances/") ||
      path === "/app/instances" ||
      path.startsWith("/app/instances/")
    );
  }
  if (href === "/audit") {
    return (
      path === "/audit" ||
      path.startsWith("/audit/") ||
      path === "/app/audit" ||
      path.startsWith("/app/audit/")
    );
  }
  return path === href || path.startsWith(`${href}/`);
}
