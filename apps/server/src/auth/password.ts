/**
 * Scrypt password hashing (issue #86). Uses Node's built-in `node:crypto`
 * scrypt asynchronously so verification never blocks the event loop. The
 * canonical stored form is PHC-style:
 * `$scrypt$ln=14,r=8,p=1$<salt>$<hash>` (base64url, no padding). Verification
 * also accepts legacy `scrypt$N$r$p$salt$hash` and `scrypt$salt$hash` forms
 * with hex or base64/base64url salt/hash encodings.
 */
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

export const SCRYPT_N = 16384;
export const SCRYPT_R = 8;
export const SCRYPT_P = 1;
export const SCRYPT_KEY_LENGTH = 64;
export const SCRYPT_SALT_BYTES = 16;

/**
 * Canonical scrypt hash (issue #160) used only to equalize login verification
 * cost on miss paths: same parameters, salt length, and derived-key length as
 * `hashPassword`, so verifying against it performs the same derivation work.
 * No account stores this hash; miss paths discard the match result.
 */
export const DUMMY_PASSWORD_HASH =
  "$scrypt$ln=14,r=8,p=1$BwcHBwcHBwcHBwcHBwcHBw" +
  "$2_1CHE7KMnJf5hgSVndFi07gA3sfn1gTnlfWo1Hk6WWQ2AztAHdrHoDFTpEJPvD175anHy1SjXlWcF_h46KJKg";

const MAX_N = 1 << 20;
const MAX_R = 32;
const MAX_P = 16;
const MIN_SALT_BYTES = 8;
const MAX_SALT_BYTES = 64;
const MIN_HASH_BYTES = 16;
const MAX_HASH_BYTES = 128;

export interface ScryptParams {
  N: number;
  r: number;
  p: number;
  salt: Buffer;
  hash: Buffer;
}

function deriveKey(
  password: string,
  salt: Buffer,
  keyLength: number,
  N: number,
  r: number,
  p: number,
): Promise<Buffer> {
  const maxmem = Math.max(
    64 * 1024 * 1024,
    Math.min(512 * 1024 * 1024, 256 * N * r),
  );
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, { N, r, p, maxmem }, (error, derived) => {
      if (error !== null) {
        reject(error);
        return;
      }
      resolve(derived);
    });
  });
}

/** Generates a canonical scrypt hash with a fresh 16-byte random salt. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SCRYPT_SALT_BYTES);
  const derived = await deriveKey(
    password,
    salt,
    SCRYPT_KEY_LENGTH,
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
  );
  const ln = Math.log2(SCRYPT_N);
  return (
    `$scrypt$ln=${ln},r=${SCRYPT_R},p=${SCRYPT_P}` +
    `$${salt.toString("base64url")}$${derived.toString("base64url")}`
  );
}

function decodeBytes(part: string): Buffer | null {
  if (part === "") return null;
  if (/^[0-9a-fA-F]+$/.test(part) && part.length % 2 === 0) {
    return Buffer.from(part, "hex");
  }
  const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) return null;
  const decoded = Buffer.from(normalized, "base64");
  return decoded.length > 0 ? decoded : null;
}

function parsePositiveInt(raw: string | undefined): number | null {
  if (raw === undefined || !/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function parseParamSegment(segment: string): { N: number; r: number; p: number } | null {
  const trimmed = segment.trim();
  const plain = /^(\d+),(\d+),(\d+)$/.exec(trimmed);
  if (plain !== null) {
    const N = parsePositiveInt(plain[1]);
    const r = parsePositiveInt(plain[2]);
    const p = parsePositiveInt(plain[3]);
    if (N === null || r === null || p === null) return null;
    return { N, r, p };
  }
  let N: number | null = null;
  let r = SCRYPT_R;
  let p = SCRYPT_P;
  for (const item of trimmed.split(",")) {
    const eq = item.indexOf("=");
    if (eq <= 0) return null;
    const key = item.slice(0, eq).trim().toLowerCase();
    const value = item.slice(eq + 1).trim();
    if (key === "ln" || key === "log_n" || key === "logn") {
      const exponent = parsePositiveInt(value);
      if (exponent === null || exponent > 20) return null;
      N = 1 << exponent;
    } else if (key === "n") {
      N = parsePositiveInt(value);
    } else if (key === "r") {
      r = parsePositiveInt(value) ?? 0;
    } else if (key === "p") {
      p = parsePositiveInt(value) ?? 0;
    } else {
      return null;
    }
  }
  if (N === null) return null;
  return { N, r, p };
}

function decodeSegments(saltPart: string, hashPart: string): { salt: Buffer; hash: Buffer } | null {
  const salt = decodeBytes(saltPart);
  const hash = decodeBytes(hashPart);
  if (salt === null || hash === null) return null;
  if (salt.length < MIN_SALT_BYTES || salt.length > MAX_SALT_BYTES) return null;
  if (hash.length < MIN_HASH_BYTES || hash.length > MAX_HASH_BYTES) return null;
  return { salt, hash };
}

function validParams(N: number, r: number, p: number): boolean {
  return (
    Number.isInteger(N) &&
    N >= 2 &&
    N <= MAX_N &&
    (N & (N - 1)) === 0 &&
    Number.isInteger(r) &&
    r >= 1 &&
    r <= MAX_R &&
    Number.isInteger(p) &&
    p >= 1 &&
    p <= MAX_P
  );
}

/** Parses each stored hash format; returns null for anything malformed. */
export function parseScryptHash(stored: string): ScryptParams | null {
  if (typeof stored !== "string") return null;
  const trimmed = stored.trim();
  if (trimmed === "") return null;
  const prefix = trimmed.startsWith("$") ? trimmed.slice(1) : trimmed;
  let rest: string[];
  if (prefix.startsWith("scrypt$")) {
    rest = prefix.slice("scrypt$".length).split("$");
  } else if (prefix.startsWith("scrypt:")) {
    rest = prefix.slice("scrypt:".length).split(":");
  } else if (prefix.includes(":") && !prefix.includes("$")) {
    // Legacy `salt:hash` pair with default scrypt parameters.
    rest = prefix.split(":");
  } else {
    return null;
  }

  let N = SCRYPT_N;
  let r = SCRYPT_R;
  let p = SCRYPT_P;
  let saltPart: string | undefined;
  let hashPart: string | undefined;

  if (rest.length === 2) {
    [saltPart, hashPart] = rest;
  } else if (rest.length === 3) {
    const parsed = parseParamSegment(rest[0] as string);
    if (parsed === null) return null;
    ({ N, r, p } = parsed);
    [saltPart, hashPart] = [rest[1], rest[2]];
  } else if (rest.length === 5) {
    const parsedN = parsePositiveInt(rest[0]);
    const parsedR = parsePositiveInt(rest[1]);
    const parsedP = parsePositiveInt(rest[2]);
    if (parsedN === null || parsedR === null || parsedP === null) return null;
    N = parsedN;
    r = parsedR;
    p = parsedP;
    saltPart = rest[3];
    hashPart = rest[4];
  } else {
    return null;
  }

  if (!validParams(N, r, p) || saltPart === undefined || hashPart === undefined) return null;
  const decoded = decodeSegments(saltPart, hashPart);
  if (decoded === null) return null;
  return { N, r, p, salt: decoded.salt, hash: decoded.hash };
}

/** Verifies a password against any supported scrypt hash format. */
export async function verifyPassword(
  password: string,
  stored: string | null | undefined,
): Promise<boolean> {
  if (typeof password !== "string" || typeof stored !== "string") return false;
  const params = parseScryptHash(stored);
  if (params === null) return false;
  try {
    const derived = await deriveKey(
      password,
      params.salt,
      params.hash.length,
      params.N,
      params.r,
      params.p,
    );
    if (derived.length !== params.hash.length) return false;
    return timingSafeEqual(derived, params.hash);
  } catch {
    return false;
  }
}
