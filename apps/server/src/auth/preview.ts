/**
 * Anonymous read-only demo preview identity (issue #374): requests carrying
 * the public-host preview cookie resolve to the fixed demo tenant without a
 * session row. The existing demo-tenant mutation guard in the API middleware
 * keeps every write refused with `403 demo_read_only`.
 */
import { hasDemoPreviewCookie } from "@kintsugi/shared";
import { DEMO_PREVIEW_USER_ID, DEMO_TENANT_ID } from "../demo/ids.js";
import type { AuthContext } from "./service.js";

export function resolveDemoPreviewAuth(
  cookieHeader: string | null | undefined,
): AuthContext | null {
  if (!hasDemoPreviewCookie(cookieHeader)) return null;
  return {
    tenantId: DEMO_TENANT_ID,
    userId: DEMO_PREVIEW_USER_ID,
    role: "member",
    preview: true,
  };
}
