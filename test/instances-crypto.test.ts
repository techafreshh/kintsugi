import { describe, expect, it } from "vitest";
import {
  ENCRYPTION_KEY_ENV,
  ENCRYPTION_KEY_ID_ENV,
  decryptApiKey,
  encryptApiKey,
  generateWebhookSecret,
  generateWebhookToken,
  hashWebhookSecret,
  hashWebhookToken,
  instanceAad,
  loadEncryptionConfig,
  verifyWebhookSecret,
} from "../apps/server/src/security/crypto.js";

function fixture(parts: string[]): string {
  return parts.join("");
}

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const INSTANCE_ID = "33333333-3333-4333-8333-333333333333";
const PLAINTEXT_KEY = fixture(["n8n", "-live", "-key-", "12345"]);
const HEX_KEY = "a".repeat(64);
const BASE64_KEY = Buffer.from("b".repeat(32), "utf8").toString("base64");

function configFrom(raw: string | undefined, keyId?: string) {
  return loadEncryptionConfig({
    ...(raw === undefined ? {} : { [ENCRYPTION_KEY_ENV]: raw }),
    ...(keyId === undefined ? {} : { [ENCRYPTION_KEY_ID_ENV]: keyId }),
  });
}

describe("encryption config parsing", () => {
  it("derives the same 32-byte key from hex, base64, base64url, and passphrase", () => {
    const hex = configFrom(` ${HEX_KEY} `);
    expect(hex.key).toHaveLength(32);
    expect(hex.key.equals(Buffer.from(HEX_KEY, "hex"))).toBe(true);
    expect(hex.ephemeral).toBe(false);
    expect(hex.keyId).toMatch(/^key-[0-9a-f]{16}$/);

    const b64 = configFrom(BASE64_KEY);
    expect(b64.key.equals(Buffer.from("b".repeat(32), "utf8"))).toBe(true);

    const b64url = configFrom(Buffer.from("b".repeat(32), "utf8").toString("base64url"));
    expect(b64url.key.equals(b64.key)).toBe(true);
    expect(b64url.keyId).toBe(b64.keyId);

    const passphrase = configFrom("  correct horse battery staple  ");
    expect(passphrase.key).toHaveLength(32);
    expect(passphrase.keyId).toBe(
      configFrom("correct horse battery staple").keyId,
    );
    expect(passphrase.key.equals(b64.key)).toBe(false);
  });

  it("honors an explicit key id and never embeds key material in it", () => {
    const config = configFrom(HEX_KEY, "  primary-2026  ");
    expect(config.keyId).toBe("primary-2026");

    const blankId = configFrom(HEX_KEY, "   ");
    expect(blankId.keyId).toMatch(/^key-[0-9a-f]{16}$/);
  });

  it("keeps an unset or blank key usable with a process-ephemeral random key", () => {
    const unset = configFrom(undefined);
    const blank = configFrom("   ");
    expect(unset.key).toHaveLength(32);
    expect(blank.key).toHaveLength(32);
    expect(unset.ephemeral).toBe(true);
    expect(blank.ephemeral).toBe(true);
    expect(unset.keyId).toMatch(/^ephemeral-[0-9a-f]{16}$/);
    expect(unset.keyId).not.toBe(blank.keyId);
    expect(unset.key.equals(blank.key)).toBe(false);
  });
});

describe("AES-256-GCM envelope encryption", () => {
  const config = configFrom(HEX_KEY, "test-kid");
  const options = { config, tenantId: TENANT_A, instanceId: INSTANCE_ID };

  it("round-trips the API key and binds ciphertext to tenant_id:instance_id", () => {
    const envelope = encryptApiKey(PLAINTEXT_KEY, options);
    expect(instanceAad(TENANT_A, INSTANCE_ID)).toBe(`${TENANT_A}:${INSTANCE_ID}`);
    expect(decryptApiKey(envelope, options)).toBe(PLAINTEXT_KEY);
    expect(envelope).not.toContain(PLAINTEXT_KEY);
    expect(envelope).not.toContain(HEX_KEY);

    const parsed = JSON.parse(envelope) as Record<string, unknown>;
    expect(parsed.v).toBe(1);
    expect(parsed.alg).toBe("AES-256-GCM");
    expect(parsed.kid).toBe("test-kid");
    expect(typeof parsed.data).toBe("object");
    expect(typeof parsed.dek).toBe("object");

    expect(() =>
      decryptApiKey(envelope, { ...options, tenantId: TENANT_B }),
    ).toThrow(/api_key_decryption_failed/);
    expect(() =>
      decryptApiKey(envelope, { ...options, instanceId: TENANT_B }),
    ).toThrow(/api_key_decryption_failed/);
  });

  it("uses a fresh data key for every encryption", () => {
    const first = encryptApiKey(PLAINTEXT_KEY, options);
    const second = encryptApiKey(PLAINTEXT_KEY, options);
    expect(first).not.toBe(second);
    expect(decryptApiKey(first, options)).toBe(PLAINTEXT_KEY);
    expect(decryptApiKey(second, options)).toBe(PLAINTEXT_KEY);
  });

  it("rejects tampered ciphertext, tags, key ids, and wrong master keys", () => {
    const envelope = encryptApiKey(PLAINTEXT_KEY, options);
    const parsed = JSON.parse(envelope) as {
      kid: string;
      data: { iv: string; tag: string; ct: string };
      dek: { iv: string; tag: string; ct: string };
    };

    const flipHead = (value: string): string => {
      const first = value.slice(0, 1);
      return `${first === "A" ? "B" : "A"}${value.slice(1)}`;
    };

    const tamperedCt = structuredClone(parsed);
    tamperedCt.data.ct = flipHead(tamperedCt.data.ct);
    expect(() => decryptApiKey(JSON.stringify(tamperedCt), options)).toThrow(
      /api_key_decryption_failed/,
    );

    const tamperedTag = structuredClone(parsed);
    tamperedTag.data.tag = flipHead(tamperedTag.data.tag);
    expect(() => decryptApiKey(JSON.stringify(tamperedTag), options)).toThrow(
      /api_key_decryption_failed/,
    );

    const tamperedDek = structuredClone(parsed);
    tamperedDek.dek.ct = flipHead(tamperedDek.dek.ct);
    expect(() => decryptApiKey(JSON.stringify(tamperedDek), options)).toThrow(
      /api_key_decryption_failed/,
    );

    const wrongKid = structuredClone(parsed);
    wrongKid.kid = "another-kid";
    expect(() => decryptApiKey(JSON.stringify(wrongKid), options)).toThrow(
      /api_key_decryption_failed/,
    );

    const wrongKey = configFrom("c".repeat(64), "test-kid");
    expect(() => decryptApiKey(envelope, { ...options, config: wrongKey })).toThrow(
      /api_key_decryption_failed/,
    );

    for (const malformed of ["", "{", "null", "[]", "{}"]) {
      expect(() => decryptApiKey(malformed, options)).toThrow(
        /api_key_decryption_failed/,
      );
    }
  });
});

describe("webhook credentials", () => {
  it("generates unguessable URL-safe tokens and secrets", () => {
    const tokens = new Set<string>();
    const secrets = new Set<string>();
    for (let i = 0; i < 8; i += 1) {
      const token = generateWebhookToken();
      const secret = generateWebhookSecret();
      expect(token).toMatch(/^whk_[A-Za-z0-9_-]{43}$/);
      expect(secret).toMatch(/^whs_[A-Za-z0-9_-]{43}$/);
      tokens.add(token);
      secrets.add(secret);
    }
    expect(tokens.size).toBe(8);
    expect(secrets.size).toBe(8);
  });

  it("hashes tokens/secrets as SHA-256 hex and verifies secrets in constant time", () => {
    const token = generateWebhookToken();
    const secret = generateWebhookSecret();
    const tokenHash = hashWebhookToken(token);
    const secretHash = hashWebhookSecret(secret);

    expect(tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(secretHash).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenHash).not.toContain(token);
    expect(secretHash).not.toContain(secret);
    expect(hashWebhookToken(token)).toBe(tokenHash);
    expect(hashWebhookSecret(secret)).toBe(secretHash);
    expect(tokenHash).not.toBe(secretHash);

    expect(verifyWebhookSecret(secret, secretHash)).toBe(true);
    expect(verifyWebhookSecret(`${secret}-old`, secretHash)).toBe(false);
    expect(verifyWebhookSecret("", secretHash)).toBe(false);
    expect(verifyWebhookSecret(secret, "")).toBe(false);
    expect(verifyWebhookSecret(secret, "not-a-hash")).toBe(false);
    expect(verifyWebhookSecret(secret, secretHash.toUpperCase())).toBe(false);
  });
});
