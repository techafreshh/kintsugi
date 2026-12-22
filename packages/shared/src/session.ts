/**
 * Session cookie contract shared by the v2 API and both static web hosts.
 * Pure string parsing/formatting only: no Node builtins, framework imports,
 * or I/O.
 */

export const SESSION_COOKIE_NAME = "kintsugi_session";
export const SESSION_HINT_COOKIE_NAME = "kintsugi_session_hint";
export const SESSION_HINT_COOKIE_VALUE = "1";
export const SESSION_HINT_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
export const DEMO_PREVIEW_COOKIE_NAME = "kintsugi_demo_preview";
export const DEMO_PREVIEW_COOKIE_VALUE = "1";
export const DEMO_PREVIEW_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

function cookieValue(header: string | null | undefined, name: string): string | null {
  if (header === null || header === undefined || header.trim() === "") return null;
  for (const segment of header.split(";")) {
    const eq = segment.indexOf("=");
    if (eq <= 0) continue;
    if (segment.slice(0, eq).trim() !== name) continue;
    let value = segment.slice(eq + 1).trim();
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      value = value.slice(1, -1);
    }
    return value === "" ? null : value;
  }
  return null;
}

/** True when the request carries a non-empty HttpOnly session cookie. */
export function hasSessionCookie(header: string | null | undefined): boolean {
  return cookieValue(header, SESSION_COOKIE_NAME) !== null;
}

/** True when the request carries the readable non-secret session hint cookie. */
export function hasSessionHintCookie(header: string | null | undefined): boolean {
  return cookieValue(header, SESSION_HINT_COOKIE_NAME) !== null;
}

/** True when the request carries the read-only demo preview cookie. */
export function hasDemoPreviewCookie(header: string | null | undefined): boolean {
  return cookieValue(header, DEMO_PREVIEW_COOKIE_NAME) !== null;
}

/** `Set-Cookie` value for the readable hint cookie set alongside a session. */
export function sessionHintSetCookie(secure = false): string {
  const attributes = [
    `${SESSION_HINT_COOKIE_NAME}=${SESSION_HINT_COOKIE_VALUE}`,
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${SESSION_HINT_MAX_AGE_SECONDS}`,
  ];
  if (secure) attributes.push("Secure");
  return attributes.join("; ");
}

/** `Set-Cookie` value clearing the readable hint cookie on logout. */
export function sessionHintClearSetCookie(secure = false): string {
  const attributes = [
    `${SESSION_HINT_COOKIE_NAME}=`,
    "Path=/",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (secure) attributes.push("Secure");
  return attributes.join("; ");
}

/** `Set-Cookie` value establishing the read-only demo preview mode. */
export function demoPreviewSetCookie(secure = false): string {
  const attributes = [
    `${DEMO_PREVIEW_COOKIE_NAME}=${DEMO_PREVIEW_COOKIE_VALUE}`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${DEMO_PREVIEW_MAX_AGE_SECONDS}`,
  ];
  if (secure) attributes.push("Secure");
  return attributes.join("; ");
}

/** `Set-Cookie` value clearing the demo preview cookie on login/logout. */
export function demoPreviewClearSetCookie(secure = false): string {
  const attributes = [
    `${DEMO_PREVIEW_COOKIE_NAME}=`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (secure) attributes.push("Secure");
  return attributes.join("; ");
}
