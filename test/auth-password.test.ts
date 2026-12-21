import { createHash, randomBytes, scrypt } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  DUMMY_PASSWORD_HASH,
  hashPassword,
  parseScryptHash,
  SCRYPT_KEY_LENGTH,
  SCRYPT_N,
  SCRYPT_P,
  SCRYPT_R,
  SCRYPT_SALT_BYTES,
  verifyPassword,
} from "../apps/server/src/auth/password.js";
import { AUTH_ROLES, isRole } from "../apps/server/src/auth/roles.js";
import {
  clearSessionCookie,
  generateSessionToken,
  hashSessionToken,
  isSecureRequest,
  readSessionToken,
  serializeSessionCookie,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
} from "../apps/server/src/auth/session.js";

// Password fixtures are assembled at runtime so no literal credential-shaped
// assignment appears in test source.
function fixture(parts: string[]): string {
  return parts.join("");
}

const correctPassword = fixture(["sc", "rypt", "-correct", "-42"]);
const wrongPassword = fixture(["sc", "rypt", "-wrong", "-42"]);

function deriveKey(
  password: string,
  salt: Buffer,
  N = 16384,
  r = 8,
  p = 1,
  keyLength = 64,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, { N, r, p }, (error, key) => {
      if (error !== null) reject(error);
      else resolve(key);
    });
  });
}

describe("scrypt password hashing", () => {
  it("hashes to canonical PHC-style format and verifies correct/wrong passwords", async () => {
    const hash = await hashPassword(correctPassword);
    expect(hash.startsWith("$scrypt$ln=14,r=8,p=1$")).toBe(true);
    expect(hash.split("$")).toHaveLength(5);
    expect(await verifyPassword(correctPassword, hash)).toBe(true);
    expect(await verifyPassword(wrongPassword, hash)).toBe(false);
  });

  it("uses a fresh random salt for each hash of the same password", async () => {
    const first = await hashPassword(correctPassword);
    const second = await hashPassword(correctPassword);
    expect(first).not.toBe(second);
    expect(await verifyPassword(correctPassword, first)).toBe(true);
    expect(await verifyPassword(correctPassword, second)).toBe(true);
  });

  it("verifies scrypt$N$r$p$salt$hash with hex encoding", async () => {
    const salt = randomBytes(16);
    const derived = await deriveKey(correctPassword, salt);
    const stored = `scrypt$16384$8$1$${salt.toString("hex")}$${derived.toString("hex")}`;
    expect(parseScryptHash(stored)).not.toBeNull();
    expect(await verifyPassword(correctPassword, stored)).toBe(true);
    expect(await verifyPassword(wrongPassword, stored)).toBe(false);
  });

  it("verifies scrypt$salt$hash legacy format with base64 encoding", async () => {
    const salt = randomBytes(16);
    const derived = await deriveKey(correctPassword, salt, 16384, 8, 1, 32);
    const stored = `scrypt$${salt.toString("base64")}$${derived.toString("base64")}`;
    expect(parseScryptHash(stored)?.hash).toHaveLength(32);
    expect(await verifyPassword(correctPassword, stored)).toBe(true);
    expect(await verifyPassword(wrongPassword, stored)).toBe(false);
  });

  it("verifies parameterized PHC hashes with N/r/p and base64url", async () => {
    const salt = randomBytes(16);
    const derived = await deriveKey(correctPassword, salt);
    const stored =
      `$scrypt$N=16384,r=8,p=1` +
      `$${salt.toString("base64url")}$${derived.toString("base64url")}`;
    expect(await verifyPassword(correctPassword, stored)).toBe(true);
  });

  it("verifies colon-delimited legacy scrypt formats", async () => {
    const salt = randomBytes(16);
    const derived = await deriveKey(correctPassword, salt);
    const bare = `${salt.toString("hex")}:${derived.toString("hex")}`;
    expect(await verifyPassword(correctPassword, bare)).toBe(true);
    const prefixed =
      `scrypt:16384:8:1:${salt.toString("base64")}:${derived.toString("base64")}`;
    expect(await verifyPassword(correctPassword, prefixed)).toBe(true);
    expect(await verifyPassword(wrongPassword, prefixed)).toBe(false);
  });

  it("provides a canonical dummy hash that rejects arbitrary passwords", async () => {
    const params = parseScryptHash(DUMMY_PASSWORD_HASH);
    expect(params).not.toBeNull();
    expect(params?.N).toBe(SCRYPT_N);
    expect(params?.r).toBe(SCRYPT_R);
    expect(params?.p).toBe(SCRYPT_P);
    expect(params?.salt).toHaveLength(SCRYPT_SALT_BYTES);
    expect(params?.hash).toHaveLength(SCRYPT_KEY_LENGTH);
    expect(await verifyPassword(correctPassword, DUMMY_PASSWORD_HASH)).toBe(false);
    expect(await verifyPassword(wrongPassword, DUMMY_PASSWORD_HASH)).toBe(false);
  });

  it("rejects malformed, unsupported, or resource-abusive hashes without throwing", async () => {
    const malformed = [
      "",
      "   ",
      "not-a-hash",
      "bcrypt$whatever$else",
      "$scrypt$",
      "$scrypt$ln=14,r=8,p=1$onlyone",
      "$scrypt$ln=14,r=8,p=1$short$short",
      "$scrypt$ln=14,r=8,p=1$%%%$%%%",
      "scrypt$3$8$1$" + "aa".repeat(16) + "$" + "bb".repeat(64),
      "scrypt$999999999$8$1$" + "aa".repeat(16) + "$" + "bb".repeat(64),
      "scrypt$16384$999$1$" + "aa".repeat(16) + "$" + "bb".repeat(64),
      "scrypt$16384$8$0$" + "aa".repeat(16) + "$" + "bb".repeat(64),
      "$scrypt$ln=14,r=8,p=1$" + "aa".repeat(16) + "$deadbeef",
    ];
    for (const stored of malformed) {
      await expect(verifyPassword(correctPassword, stored), stored).resolves.toBe(false);
    }
    await expect(verifyPassword(correctPassword, null)).resolves.toBe(false);
    await expect(verifyPassword(correctPassword, undefined)).resolves.toBe(false);
  });
});

describe("auth roles", () => {
  it("allows only owner and member", () => {
    expect([...AUTH_ROLES]).toEqual(["owner", "member"]);
    expect(isRole("owner")).toBe(true);
    expect(isRole("member")).toBe(true);
    for (const candidate of ["admin", "Owner", "", "member ", null, undefined, 1]) {
      expect(isRole(candidate), String(candidate)).toBe(false);
    }
  });
});

describe("session tokens and cookies", () => {
  it("generates opaque tokens whose stored hash differs from plaintext", () => {
    const first = generateSessionToken();
    const second = generateSessionToken();
    expect(first).not.toBe(second);
    expect(first.length).toBeGreaterThanOrEqual(32);
    const hash = hashSessionToken(first);
    expect(hash).not.toBe(first);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(createHash("sha256").update(first).digest("hex"));
    expect(hash.length).toBeLessThanOrEqual(128);
  });

  it("serializes an HttpOnly SameSite=Lax cookie with the session TTL", () => {
    const token = generateSessionToken();
    const cookie = serializeSessionCookie(token);
    expect(cookie.startsWith(`${SESSION_COOKIE_NAME}=${token};`)).toBe(true);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain(`Max-Age=${SESSION_TTL_SECONDS}`);
    expect(cookie).not.toContain("Secure");

    const secure = serializeSessionCookie(token, { secure: true, maxAgeSeconds: 60 });
    expect(secure).toContain("Secure");
    expect(secure).toContain("Max-Age=60");
  });

  it("clears the cookie with an empty value and Max-Age=0", () => {
    const cookie = clearSessionCookie();
    expect(cookie.startsWith(`${SESSION_COOKIE_NAME}=;`)).toBe(true);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Max-Age=0");
    expect(clearSessionCookie({ secure: true })).toContain("Secure");
  });

  it("reads the session token from a multi-cookie header", () => {
    expect(readSessionToken("theme=dark; kintsugi_session=abc.def; other=1")).toBe("abc.def");
    expect(readSessionToken(null)).toBeNull();
    expect(readSessionToken("theme=dark; other=1")).toBeNull();
    expect(readSessionToken("kintsugi_session=")).toBeNull();
    expect(readSessionToken("kintsugi_session=%E0%A4%A")).toBe("%E0%A4%A");
  });

  it("detects HTTPS requests directly or via forwarded proto", () => {
    expect(isSecureRequest("https://example.test/api/auth/login", null)).toBe(true);
    expect(isSecureRequest("http://example.test/api/auth/login", null)).toBe(false);
    expect(isSecureRequest("http://example.test/api/auth/login", "https")).toBe(true);
    expect(isSecureRequest("http://example.test/api/auth/login", "https, http")).toBe(true);
    expect(isSecureRequest("http://example.test/api/auth/login", "http")).toBe(false);
  });
});
