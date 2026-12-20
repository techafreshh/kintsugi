import type React from "react";
import { AppShell } from "@/components/app-shell";
import { AuthGate, AuthProvider, TenantContext } from "@/features/auth";

/**
 * Authenticated route-group layout (issue #103): composes the session
 * provider, app shell chrome, tenant context header slot, and auth gate.
 * Session and tenant state live in feature modules; this entrypoint only
 * composes them.
 */
export default function AppLayout({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <AuthProvider>
      <AppShell context={<TenantContext />}>
        <AuthGate>{children}</AuthGate>
      </AppShell>
    </AuthProvider>
  );
}
