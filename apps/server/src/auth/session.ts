/**
 * Opaque session token and cookie helpers (issue #86). Raw tokens are only
 * handed to the client in an HttpOnly cookie; the database stores the
 * SHA-256 hex digest so a leaked sessions row cannot be replayed.
 */
import { createHash, randomBytes } from "node:crypto";
import { SESSION_COOKIE_NAME } from "@kintsugi/shared";

export { SESSION_COOKIE_NAME };
export {
  DEMO_PREVIEW_COOKIE_NAME,
  demoPreviewClearSetCookie,
  demoPreviewSetCookie,
  hasDemoPreviewCookie,
  sessionHintClearSetCookie,
  sessionHintSetCookie,
} from "@kintsugi/shared";
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const SESSION_TOKEN_BYTES = 32;

/** Generates a 256-bit opaque session token (base64url, cookie-safe). */
export function generateSessionToken(): string {
  return randomBytes(SESSION_TOKEN_BYTES).toString("base64url");
}

/** Hashes a raw session token for storage and lookup. */
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Extracts the session cookie value from a raw `Cookie` header. */
export function readSessionToken(header: string | null | undefined): string | null {
  if (header === null || header === undefined || header.trim() === "") return null;
  for (const segment of header.split(";")) {
    const eq = segment.indexOf("=");
    if (eq <= 0) continue;
    const name = segment.slice(0, eq).trim();
    if (name !== SESSION_COOKIE_NAME) continue;
    let value = segment.slice(eq + 1).trim();
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      value = value.slice(1, -1);
    }
    const decoded = safeDecode(value);
    return decoded === "" ? null : decoded;
  }
  return null;
}

export interface SessionCookieOptions {
  maxAgeSeconds?: number;
  secure?: boolean;
}

function cookieAttributes(maxAgeSeconds: number, secure: boolean): string {
  const attributes = [
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) attributes.push("Secure");
  return attributes.join("; ");
}

/** Serializes the `Set-Cookie` value that establishes a session. */
export function serializeSessionCookie(token: string, options: SessionCookieOptions = {}): string {
  const maxAge = options.maxAgeSeconds ?? SESSION_TTL_SECONDS;
  return `${SESSION_COOKIE_NAME}=${token}; ${cookieAttributes(maxAge, options.secure === true)}`;
}

/** Serializes the `Set-Cookie` value that clears the session cookie. */
export function clearSessionCookie(options: Omit<SessionCookieOptions, "maxAgeSeconds"> = {}): string {
  return `${SESSION_COOKIE_NAME}=; ${cookieAttributes(0, options.secure === true)}`;
}

/** True only for HTTPS requests (direct or behind a TLS-terminating proxy). */
export function isSecureRequest(url: string, forwardedProto?: string | null): boolean {
  if (forwardedProto !== null && forwardedProto !== undefined) {
    const first = forwardedProto.split(",")[0]?.trim().toLowerCase();
    if (first === "https") return true;
  }
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}
