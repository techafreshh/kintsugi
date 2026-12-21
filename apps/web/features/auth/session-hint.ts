/**
 * Browser-only session marker helpers. Mirrors the shared cookie contract
 * (`packages/shared/src/session.ts`) with literal names because the static
 * export bundles client code without the workspace package dependency.
 */

const SESSION_COOKIE_NAME = "kintsugi_session";
const SESSION_HINT_COOKIE_NAME = "kintsugi_session_hint";
const SESSION_HINT_COOKIE_VALUE = "1";
const SESSION_HINT_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

function readCookie(header: string, name: string): string | null {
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

interface SessionHintDocument {
  cookie: string;
}

// The root tsconfig has no DOM lib, so browser globals are read through globalThis.
function sessionDocument(): SessionHintDocument | undefined {
  return (globalThis as { document?: SessionHintDocument }).document;
}

/** True when the browser exposes either a session cookie or its hint marker. */
export function hasBrowserSession(): boolean {
  const doc = sessionDocument();
  if (doc === undefined) return false;
  return (
    readCookie(doc.cookie, SESSION_HINT_COOKIE_NAME) !== null ||
    readCookie(doc.cookie, SESSION_COOKIE_NAME) !== null
  );
}

/** Mark a successful login so the client can gate `/app` before `/me` replies. */
export function setSessionHint(): void {
  const doc = sessionDocument();
  if (doc === undefined) return;
  const location = (globalThis as { location?: { protocol?: string } }).location;
  const secure = location?.protocol === "https:";
  const attributes = [
    `${SESSION_HINT_COOKIE_NAME}=${SESSION_HINT_COOKIE_VALUE}`,
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${SESSION_HINT_MAX_AGE_SECONDS}`,
  ];
  if (secure) attributes.push("Secure");
  doc.cookie = attributes.join("; ");
}

/** Clear the readable marker (used alongside logout flows). */
export function clearSessionHint(): void {
  const doc = sessionDocument();
  if (doc === undefined) return;
  doc.cookie = `${SESSION_HINT_COOKIE_NAME}=; Path=/; SameSite=Lax; Max-Age=0`;
}
