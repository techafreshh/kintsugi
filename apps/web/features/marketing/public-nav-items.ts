/** Public navigation contract (issue #110): exact labels and order. */
export interface PublicNavItem {
  label: string;
  href: string;
}

export const PUBLIC_NAV_ITEMS: readonly PublicNavItem[] = [
  { label: "Sign in", href: "/login" },
  { label: "Demo", href: "/demo" },
  { label: "Benchmark", href: "/bench" },
  { label: "Docs", href: "/docs" },
];

/** True when `pathname` is the public route or a nested path under it. */
export function isPublicNavActive(
  href: string,
  pathname: string | null | undefined,
): boolean {
  const path = pathname ?? "";
  if (href === "/") {
    return path === "/";
  }
  return path === href || path === `${href}/` || path.startsWith(`${href}/`);
}
