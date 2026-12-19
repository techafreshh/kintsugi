/**
 * Instance credential cryptography (issue #89): AES-256-GCM envelope
 * encryption for stored n8n API keys plus unguessable webhook credentials
 * stored only as SHA-256 hashes. Envelope ciphertext is bound to the owning
 * tenant and instance through AAD `${tenantId}:${instanceId}`; decryption
 * failures throw generic errors and never include plaintext or key material.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

export const ENCRYPTION_KEY_ENV = "KINTSUGI_ENCRYPTION_KEY";
export const ENCRYPTION_KEY_ID_ENV = "KINTSUGI_ENCRYPTION_KEY_ID";

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const WEBHOOK_TOKEN_BYTES = 32;
const WEBHOOK_SECRET_BYTES = 32;
const ENVELOPE_VERSION = 1;
const ENVELOPE_ALG = "AES-256-GCM";
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const HEX_64 = /^[0-9a-fA-F]{64}$/;
const HEX_64_LOWER = /^[0-9a-f]{64}$/;

export interface EncryptionConfig {
  /** 32-byte key-encryption key derived from the configured env value. */
  key: Buffer;
  /** Recorded key identifier written to envelopes and the database column. */
  keyId: string;
  /** True when no key env was configured and this process made a random key. */
  ephemeral: boolean;
}

export interface EncryptApiKeyOptions {
  config: EncryptionConfig;
  tenantId: string;
  instanceId: string;
}

interface EnvelopePart {
  iv: string;
  tag: string;
  ct: string;
}

interface Envelope {
  v: number;
  alg: string;
  kid: string;
  dek: EnvelopePart;
  data: EnvelopePart;
}

type EnvRecord = Partial<Record<string, string | undefined>>;

function trimmed(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const result = value.trim();
  return result === "" ? undefined : result;
}

function decodeBase64Key(value: string): Buffer | null {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) return null;
  const padding = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + "=".repeat(padding);
  if (padded.length % 4 !== 0) return null;
  const decoded = Buffer.from(padded, "base64");
  if (decoded.length !== KEY_BYTES) return null;
  const canonical = decoded.toString("base64").replace(/=+$/, "");
  if (canonical !== normalized.replace(/=+$/, "")) return null;
  return decoded;
}

function deriveKek(raw: string): Buffer {
  if (HEX_64.test(raw)) return Buffer.from(raw, "hex");
  const decoded = decodeBase64Key(raw);
  if (decoded !== null) return decoded;
  // Arbitrary passphrases are deterministically stretched to a 32-byte key.
  return createHash("sha256").update(raw, "utf8").digest();
}

function keyFingerprint(key: Buffer): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 16);
}

/**
 * Parses `KINTSUGI_ENCRYPTION_KEY` (hex, base64/base64url, or passphrase) and
 * `KINTSUGI_ENCRYPTION_KEY_ID`; blank/unset values yield a process-ephemeral
 * random key with an `ephemeral-*` id instead of failing startup.
 */
export function loadEncryptionConfig(env: EnvRecord = process.env): EncryptionConfig {
  const raw = trimmed(env[ENCRYPTION_KEY_ENV]);
  const ephemeral = raw === undefined;
  const key = raw === undefined ? randomBytes(KEY_BYTES) : deriveKek(raw);
  const explicitId = trimmed(env[ENCRYPTION_KEY_ID_ENV]);
  const keyId =
    explicitId ??
    `${ephemeral ? "ephemeral" : "key"}-${keyFingerprint(key)}`;
  return { key, keyId, ephemeral };
}

/** AAD binding one ciphertext to its tenant and instance record. */
export function instanceAad(tenantId: string, instanceId: string): string {
  return `${tenantId}:${instanceId}`;
}

function seal(
  plaintext: Buffer,
  key: Buffer,
  aad: Buffer,
  iv: Buffer,
): EnvelopePart {
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString("base64url"),
    tag: tag.toString("base64url"),
    ct: ciphertext.toString("base64url"),
  };
}

function decodeB64Url(value: unknown): Buffer {
  if (typeof value !== "string" || !BASE64URL.test(value)) {
    throw new Error("invalid_envelope_part");
  }
  return Buffer.from(value, "base64url");
}

function open(part: unknown, key: Buffer, aad: Buffer): Buffer {
  if (typeof part !== "object" || part === null || Array.isArray(part)) {
    throw new Error("invalid_envelope_part");
  }
  const record = part as Record<string, unknown>;
  const iv = decodeB64Url(record.iv);
  const tag = decodeB64Url(record.tag);
  const ciphertext = decodeB64Url(record.ct);
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new Error("invalid_envelope_part");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function wrapAad(tenantId: string, instanceId: string): Buffer {
  return Buffer.from(`wrap:${instanceAad(tenantId, instanceId)}`, "utf8");
}

function dataAad(tenantId: string, instanceId: string): Buffer {
  return Buffer.from(instanceAad(tenantId, instanceId), "utf8");
}

/**
 * Encrypts an API key into a JSON envelope carrying the key id and both
 * AES-256-GCM layers. Every call generates a fresh data-encryption key.
 */
export function encryptApiKey(
  plaintext: string,
  options: EncryptApiKeyOptions,
): string {
  if (typeof plaintext !== "string" || plaintext === "") {
    throw new Error("api_key_required");
  }
  const { config, tenantId, instanceId } = options;
  const dek = randomBytes(KEY_BYTES);
  try {
    const wrapped = seal(
      dek,
      config.key,
      wrapAad(tenantId, instanceId),
      randomBytes(IV_BYTES),
    );
    const data = seal(
      Buffer.from(plaintext, "utf8"),
      dek,
      dataAad(tenantId, instanceId),
      randomBytes(IV_BYTES),
    );
    const envelope: Envelope = {
      v: ENVELOPE_VERSION,
      alg: ENVELOPE_ALG,
      kid: config.keyId,
      dek: wrapped,
      data,
    };
    return JSON.stringify(envelope);
  } finally {
    dek.fill(0);
  }
}

/**
 * Decrypts an envelope for the exact tenant and instance it was bound to.
 * Any malformed/tampered/wrong-context input throws a generic error.
 */
export function decryptApiKey(
  envelopeText: string,
  options: EncryptApiKeyOptions,
): string {
  try {
    const parsed: unknown = JSON.parse(envelopeText);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error("invalid_envelope");
    }
    const record = parsed as Record<string, unknown>;
    if (record.v !== ENVELOPE_VERSION || record.alg !== ENVELOPE_ALG) {
      throw new Error("invalid_envelope");
    }
    if (record.kid !== options.config.keyId) {
      throw new Error("unknown_key_id");
    }
    const dek = open(
      record.dek,
      options.config.key,
      wrapAad(options.tenantId, options.instanceId),
    );
    try {
      const plaintext = open(
        record.data,
        dek,
        dataAad(options.tenantId, options.instanceId),
      );
      return plaintext.toString("utf8");
    } finally {
      dek.fill(0);
    }
  } catch {
    throw new Error("api_key_decryption_failed");
  }
}

/** Generates an unguessable URL-safe webhook token. */
export function generateWebhookToken(): string {
  return `whk_${randomBytes(WEBHOOK_TOKEN_BYTES).toString("base64url")}`;
}

/** Generates an unguessable shared secret for the instance webhook. */
export function generateWebhookSecret(): string {
  return `whs_${randomBytes(WEBHOOK_SECRET_BYTES).toString("base64url")}`;
}

/** Hashes a webhook token for at-rest lookup; plaintext tokens are never stored. */
export function hashWebhookToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Hashes a webhook secret for at-rest verification. */
export function hashWebhookSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

/** Constant-time comparison of a presented secret against its stored hash. */
export function verifyWebhookSecret(secret: string, expectedHash: string): boolean {
  if (typeof secret !== "string" || secret === "") return false;
  if (typeof expectedHash !== "string" || !HEX_64_LOWER.test(expectedHash)) {
    return false;
  }
  const actual = Buffer.from(hashWebhookSecret(secret), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}
