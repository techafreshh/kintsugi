import { describe, expect, it } from "vitest";
import { redact, redactWorkflow } from "../src/security/redact.js";

// Issue #137: password fixture parts are assembled at runtime so this file
// carries no credential-shaped literal assignment for source scanners.
const passwordKey = ["pass", "word"].join("");
const passwordSample = ["hunter2", "hunter2"].join("");
const bearerTokenSample = ["tok", "12345678"].join("");

describe("redact", () => {
  it("redacts keyed password assignments while preserving the rest of the line", () => {
    // Issue acceptance: Cyrillic M (\u041C) stays put; only the secret value
    // is replaced.
    const result = redact(`\u041Cy key: ${passwordKey}='${passwordSample}'`);
    expect(result).toContain("[REDACTED]");
    expect(result).not.toContain(passwordSample);
    expect(result).toContain(`\u041Cy key: ${passwordKey}=`);
  });

  const githubToken = "ghp" + "_" + "A".repeat(36);
  const openAiStyle = "sk-" + "abcdefghijklmnop" + "1234";
  // Synthetic fixture values are assembled at runtime so this test file carries
  // no credential-shaped literal assignment for source scanners.
  const bearerOnlySample = "super" + "secret" + "token99";
  const jsonSecretSample = ["live", "secret", "token", "should", "redact"].join("-");
  // Issue #509: a JSON string value carrying an escaped inner quote.
  const escapedQuoteJsonValue = ["abc", "\\", '"', "defghijk"].join("");
  const jwtHeader = "eyJhbGci" + "OiJIUzI1NiJ9";
  const jwtPayload = "eyJzdWIi" + "OiIxMjM0NSJ9";
  const jwtSignature = "SflKxwRJSMeKKF2Q" + "T4fwpMeJf36POk6yJVadQssw5c";
  const jwtSample = [jwtHeader, jwtPayload, jwtSignature].join(".");
  const entropySample = "a1b2c3d4" + "e5f6g7h8i9j0klmn";

  const cases: Array<{
    name: string;
    input: string;
    redactedNeedle: string;
    expectChange: boolean;
  }> = [
    {
      name: 'JSON apiKey field is redacted',
      input: '"apiKey": "real-secret-value-123"',
      redactedNeedle: "real-secret-value-123",
      expectChange: true,
    },
    {
      name: "JSON token field with alphabet-only hyphenated value is redacted",
      input: `{"token":"${jsonSecretSample}"}`,
      redactedNeedle: jsonSecretSample,
      expectChange: true,
    },
    {
      name: "JSON quoted password field is redacted",
      input: `{"password":"${passwordSample}"}`,
      redactedNeedle: passwordSample,
      expectChange: true,
    },
    {
      name: "JSON quoted camelCase apiKey field is redacted",
      input: `{"apiKey":"${passwordSample}"}`,
      redactedNeedle: passwordSample,
      expectChange: true,
    },
    {
      name: "escaped JSON token field is redacted while quotes survive",
      input: `{\\"token\\":\\"${jsonSecretSample}\\"}`,
      redactedNeedle: jsonSecretSample,
      expectChange: true,
    },
    {
      name: "JSON token field with an escaped quote redacts the whole value",
      input: `{"token":"${escapedQuoteJsonValue}"}`,
      redactedNeedle: "defghijk",
      expectChange: true,
    },
    {
      name: "non-secret quoted JSON field is untouched",
      input: '"title":"handover-notes-for-shift"',
      redactedNeedle: "",
      expectChange: false,
    },
    {
      name: "non-secret JSON field with an escaped quote is untouched",
      input: `{"title":"plain\\"quoted"}`,
      redactedNeedle: "",
      expectChange: false,
    },
    {
      name: "api_key= bare assignment is redacted",
      input: `api_key=${openAiStyle}`,
      redactedNeedle: openAiStyle,
      expectChange: true,
    },
    {
      name: "Bearer header value is redacted",
      input: `Authorization: Bearer ${githubToken}`,
      redactedNeedle: githubToken,
      expectChange: true,
    },
    {
      name: "authorization: Bearer never strands the raw token",
      input: `authorization: Bearer ${bearerOnlySample}`,
      redactedNeedle: bearerOnlySample,
      expectChange: true,
    },
    {
      name: "JWT is redacted bare",
      input: jwtSample,
      redactedNeedle: jwtHeader,
      expectChange: true,
    },
    {
      name: "unknown key with long mixed value is redacted (entropy rule, JSON)",
      input: `"creds":"${entropySample}"`,
      redactedNeedle: entropySample,
      expectChange: true,
    },
    {
      name: "unknown key with long mixed value is redacted (entropy rule, bare)",
      input: `creds=${entropySample}`,
      redactedNeedle: entropySample,
      expectChange: true,
    },
    {
      name: "secret parameter inside a URL is still redacted by the keyed rule",
      input: "GET https://api.example.com/v1?api_key=zzz-secret-999999",
      redactedNeedle: "zzz-secret-999999",
      expectChange: true,
    },
    {
      name: "scheme:// URL values survive the entropy rule (JSON)",
      input: '"url":"https://api.example.com/v1/status"',
      redactedNeedle: "",
      expectChange: false,
    },
    {
      name: "http:// carve-out keeps diagnostic URLs (entropy rule reaches it)",
      input: "failed http://10-0-0-1x5f8k2m9p4q7r1s3t/x",
      redactedNeedle: "",
      expectChange: false,
    },
    {
      name: "prose with a password word but no assignment is untouched",
      input: '"message":"I forgot my password today"',
      redactedNeedle: "",
      expectChange: false,
    },
    {
      name: "long digit-only value is not secret-shaped",
      input: "count=123456789012345678901234",
      redactedNeedle: "",
      expectChange: false,
    },
    {
      name: "long letters-only value is not secret-shaped",
      input: "title=abcdefghijabcdefghijab",
      redactedNeedle: "",
      expectChange: false,
    },
    {
      name: "empty string stays empty",
      input: "",
      redactedNeedle: "",
      expectChange: false,
    },
  ];
  for (const { name, input, redactedNeedle, expectChange } of cases) {
    it(name, () => {
      const result = redact(input);
      if (expectChange) {
        expect(result).toContain("[REDACTED]");
        expect(result).not.toContain(redactedNeedle);
      } else {
        expect(result).toBe(input);
      }
    });
  }

  it("is idempotent: redacting already-redacted output changes nothing", () => {
    const once = redact(
      `${passwordKey}=${passwordSample} and Authorization: Bearer ${bearerTokenSample}`,
    );
    expect(redact(once)).toBe(once);
    expect(once).toContain("[REDACTED]");
  });

  it("is idempotent for JSON-quoted and escaped JSON secret fields", () => {
    const direct = redact(`{"token":"${jsonSecretSample}"}`);
    expect(direct).toBe('{"token":"[REDACTED]"}');
    expect(redact(direct)).toBe(direct);
    expect(direct.match(/\[REDACTED\]/g)).toHaveLength(1);

    const escaped = redact(`{\\"token\\":\\"${jsonSecretSample}\\"}`);
    expect(escaped).toBe('{\\"token\\":\\"[REDACTED]\\"}');
    expect(redact(escaped)).toBe(escaped);
    expect(escaped.match(/\[REDACTED\]/g)).toHaveLength(1);
  });

  it("redacts JSON-embedded secret values containing an escaped quote", () => {
    // Issue #509: the escaped inner quote must not terminate the value early.
    const direct = redact(`{"token":"${escapedQuoteJsonValue}"}`);
    expect(direct).toBe('{"token":"[REDACTED]"}');
    expect(JSON.parse(direct)).toEqual({ token: "[REDACTED]" });
    expect(direct).not.toContain("defghijk");
    expect(redact(direct)).toBe(direct);
    expect(direct.match(/\[REDACTED\]/g)).toHaveLength(1);

    const withSibling = redact(
      `{"token":"${escapedQuoteJsonValue}","title":"keep-me"}`,
    );
    expect(withSibling).toBe('{"token":"[REDACTED]","title":"keep-me"}');
    expect(JSON.parse(withSibling)).toEqual({
      token: "[REDACTED]",
      title: "keep-me",
    });

    const mixedEscapes = ["abc", "\\", '"', "def", "\\\\", "tail"].join("");
    const mixed = redact(`{"password":"${mixedEscapes}", "title":"keep-me"}`);
    expect(mixed).toBe('{"password":"[REDACTED]", "title":"keep-me"}');
    expect(redact(mixed)).toBe(mixed);

    const single = redact("{'token':'abc\\'defghijk'}");
    expect(single).toBe("{'token':'[REDACTED]'}");
    expect(redact(single)).toBe(single);

    const escapedDelimiters = JSON.stringify(
      `{"token":"${escapedQuoteJsonValue}"}`,
    ).slice(1, -1);
    const escapedResult = redact(escapedDelimiters);
    expect(escapedResult).toBe('{\\"token\\":\\"[REDACTED]\\"}');
    expect(escapedResult).not.toContain("defghijk");
    expect(redact(escapedResult)).toBe(escapedResult);

    const escapedWithSibling = redact(
      '{\\"token\\":\\"abc123defghijk\\",\\"title\\":\\"keep-me\\"}',
    );
    expect(escapedWithSibling).toBe(
      '{\\"token\\":\\"[REDACTED]\\",\\"title\\":\\"keep-me\\"}',
    );
    expect(redact(escapedWithSibling)).toBe(escapedWithSibling);

    const escapedSingleWithSibling = redact(
      "{\\'token\\':\\'abc123defghijk\\',\\'title\\':\\'keep-me\\'}",
    );
    expect(escapedSingleWithSibling).toBe(
      "{\\'token\\':\\'[REDACTED]\\',\\'title\\':\\'keep-me\\'}",
    );
    expect(redact(escapedSingleWithSibling)).toBe(escapedSingleWithSibling);

    const doublyEscapedWithSibling = redact(
      JSON.stringify(
        `{"token":"${escapedQuoteJsonValue}","title":"keep-me"}`,
      ).slice(1, -1),
    );
    expect(doublyEscapedWithSibling).toBe(
      '{\\"token\\":\\"[REDACTED]\\",\\"title\\":\\"keep-me\\"}',
    );
    expect(redact(doublyEscapedWithSibling)).toBe(doublyEscapedWithSibling);

    const nonSecret = `{"title":"plain\\"quoted"}`;
    expect(redact(nonSecret)).toBe(nonSecret);
  });

  it("redacts quoted values ending in a lone trailing backslash", () => {
    // Issue #509 regression: the closing quote after a trailing backslash must
    // still terminate and redact the value instead of leaking it unchanged.
    const trailingValue = ["abc", "\\"].join("");
    const direct = redact(`{"token":"${trailingValue}"}`);
    expect(direct).toBe('{"token":"[REDACTED]"}');
    expect(redact(direct)).toBe(direct);

    const single = redact(`token='${"hunter2" + "\\"}'`);
    expect(single).toBe("token='[REDACTED]'");
    expect(redact(single)).toBe(single);

    const threeBackslashes = ["abc", "\\".repeat(3)].join("");
    const odd = redact(`{"token":"${threeBackslashes}"}`);
    expect(odd).toBe('{"token":"[REDACTED]"}');
    expect(redact(odd)).toBe(odd);
  });

  it("never throws, even on non-string input", () => {
    expect(redact(undefined as unknown as string)).toBe("");
  });
});

describe("redactWorkflow", () => {
  it("drops credentials keys at every depth and keeps everything else intact", () => {
    const workflow = {
      name: "k",
      nodes: [
        {
          name: "HTTP",
          credentials: { httpBasicAuth: { user: "u", password: passwordSample } },
        },
      ],
      credentials: {},
      settings: { executionOrder: "v1" },
    };
    const snapshot = JSON.parse(JSON.stringify(workflow));
    const result = redactWorkflow(workflow) as Record<string, unknown>;

    expect(JSON.stringify(result)).not.toContain("credentials");
    expect(result.name).toBe("k");
    expect(result.settings).toEqual({ executionOrder: "v1" });
    const nodes = result.nodes as Array<Record<string, unknown>>;
    expect(nodes[0]?.name).toBe("HTTP");
    expect(Object.keys(nodes[0] as object)).toEqual(["name"]);
    // Input is never mutated.
    expect(workflow).toEqual(snapshot);
  });

  it("handles arrays, scalars, and null without throwing", () => {
    expect(redactWorkflow([1, "two", { credentials: { a: 1 }, keep: true }])).toEqual([
      1,
      "two",
      { keep: true },
    ]);
    expect(redactWorkflow(42)).toBe(42);
    expect(redactWorkflow("raw string")).toBe("raw string");
    expect(redactWorkflow(null)).toBeNull();
    expect(redactWorkflow(undefined)).toBeUndefined();
  });

  it("removes credentials inside deeply nested node parameters", () => {
    const workflow = {
      nodes: [{ parameters: { options: { credentials: { bearerAuth: { token: "t" } } } } }],
    };
    const result = redactWorkflow(workflow) as { nodes: Array<{ parameters: Record<string, unknown> }> };
    expect(JSON.stringify(result)).not.toContain("credentials");
    expect(result.nodes[0]?.parameters).toEqual({ options: {} });
  });
});
