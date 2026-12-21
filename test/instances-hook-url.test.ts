import { describe, expect, it } from "vitest";
import {
  buildHookUrl,
  directRequestOrigin,
  normalizePublicBaseUrl,
} from "../apps/server/src/instances/hook-url.js";

describe("normalizePublicBaseUrl", () => {
  it("trims, strips trailing slashes, and normalizes default ports", () => {
    expect(normalizePublicBaseUrl("  https://kintsugi.example/  ")).toBe(
      "https://kintsugi.example",
    );
    expect(normalizePublicBaseUrl("https://kintsugi.example:443///")).toBe(
      "https://kintsugi.example",
    );
    expect(normalizePublicBaseUrl("http://localhost:8080/")).toBe(
      "http://localhost:8080",
    );
  });

  it("preserves a base path prefix without trailing slashes", () => {
    expect(normalizePublicBaseUrl("https://kintsugi.example/kintsugi/")).toBe(
      "https://kintsugi.example/kintsugi",
    );
    expect(normalizePublicBaseUrl("http://localhost:8080/prefix/nested")).toBe(
      "http://localhost:8080/prefix/nested",
    );
  });

  it("rejects blank, malformed, non-http, credentialed, query, and fragment URLs", () => {
    for (const value of [
      undefined,
      null,
      "",
      "   ",
      "not-a-url",
      "ftp://kintsugi.example",
      "https://user:pass@kintsugi.example",
      "https://user@kintsugi.example",
      "https://kintsugi.example?x=1",
      "https://kintsugi.example/?x=1",
      "https://kintsugi.example#frag",
      "https://kintsugi.example/#frag",
    ]) {
      expect(normalizePublicBaseUrl(value), String(value)).toBeNull();
    }
  });
});

describe("directRequestOrigin", () => {
  it("returns the request URL origin including explicit ports", () => {
    expect(directRequestOrigin("http://localhost/api/instances")).toBe(
      "http://localhost",
    );
    expect(directRequestOrigin("https://direct.example:8443/api/instances")).toBe(
      "https://direct.example:8443",
    );
  });

  it("falls back to http://localhost for malformed or non-http URLs", () => {
    expect(directRequestOrigin("not-a-url")).toBe("http://localhost");
    expect(directRequestOrigin("ftp://direct.example/x")).toBe(
      "http://localhost",
    );
  });
});

describe("buildHookUrl", () => {
  it("prefers the normalized configured public base over the request origin", () => {
    expect(
      buildHookUrl({
        publicUrl: "https://kintsugi.example/prefix/",
        requestUrl: "http://internal.example:8080/api/instances",
        token: "whk_token",
      }),
    ).toBe("https://kintsugi.example/prefix/hooks/whk_token");
  });

  it("falls back to the direct request origin when publicUrl is unset or invalid", () => {
    for (const publicUrl of [undefined, null, "", "ftp://bad.example"]) {
      expect(
        buildHookUrl({
          publicUrl,
          requestUrl: "https://direct.example:8443/api/instances",
          token: "whk_token",
        }),
      ).toBe("https://direct.example:8443/hooks/whk_token");
    }
  });

  it("percent-encodes the webhook token in the hook path", () => {
    expect(
      buildHookUrl({
        publicUrl: "https://kintsugi.example/",
        requestUrl: "http://localhost/api/instances",
        token: "whk_a/b?c=d",
      }),
    ).toBe("https://kintsugi.example/hooks/whk_a%2Fb%3Fc%3Dd");
  });
});
