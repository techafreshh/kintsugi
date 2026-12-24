import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../apps/server/src/app.js";
import { ArtifactStore } from "../apps/server/src/artifacts/store.js";
import {
  createFailureService,
  type FailureRepository,
} from "../apps/server/src/failures/index.js";
import type {
  AuthContext,
  AuthService,
  LoginInput,
  LoginResult,
} from "../apps/server/src/auth/service.js";
import type {
  HookAuthResult,
  InstanceService,
} from "../apps/server/src/instances/service.js";
import {
  createCaptureService,
  parseCaptureJobData,
  type CaptureArtifactInput,
  type CaptureArtifactWriter,
  type CaptureCompletionInput,
  type CaptureFailureRecord,
  type CaptureJobInput,
  type CaptureN8nClient,
  type CapturePipelineRepository,
  type CaptureService,
} from "../apps/server/src/pipeline/capture.js";
import { extractNodeTimeline } from "../apps/server/src/pipeline/timeline.js";
import { CAPTURE_QUEUE } from "../apps/server/src/queue/contracts.js";
import type { QueueStore } from "../apps/server/src/queue/store.js";
import { redactJson, redactText } from "../apps/server/src/security/redact.js";
import { collectSecretValues, scrubSecretsInText } from "../apps/server/src/security/secrets.js";
import { sanitizeText } from "../apps/server/src/security/sanitize.js";
import { createCaptureJobHandler } from "../apps/server/src/worker/handlers/capture.js";
import { createConsumers } from "../apps/server/src/worker/handlers/index.js";
import type { MetadataJob } from "../apps/server/src/worker/handlers/types.js";

const migrationSql = readFileSync(
  "apps/server/migrations/0007_pipeline_capture.sql",
  "utf8",
);

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const INSTANCE_ID = "33333333-3333-4333-8333-333333333333";
const FAILURE_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_FAILURE_ID = "55555555-5555-4555-8555-555555555555";
const TOKEN_A = "pipeline-session-a";
const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function secretFixture(parts: string[]): string {
  return parts.join("");
}

const GITHUB_TOKEN = secretFixture(["gh", "p_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4"]);
const OPENAI_SHAPE = secretFixture(["s", "k-", "A1b2C3d4E5f6G7h8I9j0"]);
const BEARER_TOKEN = secretFixture(["bearer", " ", "A1b2C3d4E5f6G7h8"]);
const JWT_SHAPE = secretFixture([
  "eyJ",
  "hbGciOiJIUzI1NiJ9",
  ".",
  "eyJzdWIiOiIxMjM0NTY3ODkwIn0",
  ".",
  "A1b2C3d4E5f6G7h8I9j0",
]);
const KEYED_SECRET = secretFixture(["pass", "word", "=", "hunter2value"]);
const ENTROPY_ASSIGNMENT = secretFixture([
  "custom_field",
  "=",
  "a1b2c3d4e5f6g7h8i9j0k1l2",
]);

describe("pipeline capture migration contract", () => {
  it("adds the payload, timeline, artifact-key, and completion columns", () => {
    for (const column of [
      "payload_object_key text",
      "timeline jsonb",
      "timeline_object_key text",
      "execution_object_key text",
      "workflow_object_key text",
      "capture_completed_at timestamptz",
    ]) {
      const escaped = column.replace(/\s+/g, "\\s+");
      expect(migrationSql).toMatch(
        new RegExp(`ALTER TABLE failures ADD COLUMN IF NOT EXISTS ${escaped};`, "i"),
      );
    }
    expect(migrationSql).not.toMatch(/CREATE TABLE/i);
  });
});

describe("security redaction and sanitizer adapters", () => {
  it("drops credentials keys at every depth without mutating the input", () => {
    const key = ["cred", "entials"].join("");
    const nested = {
      id: "wf-1",
      nodes: [
        {
          name: "HTTP",
          parameters: { url: "https://example.test" },
          [key]: { httpBasicAuth: { user: "u" } },
        },
      ],
      [key]: { api: { id: "1" } },
    };
    const copy = JSON.parse(JSON.stringify(nested)) as unknown;
    const redacted = redactJson(nested) as Record<string, unknown>;
    expect(redacted).not.toHaveProperty(key);
    const nodes = redacted.nodes as Array<Record<string, unknown>>;
    expect(nodes[0]).not.toHaveProperty(key);
    expect(JSON.stringify(redacted)).not.toContain(key);
    expect(JSON.stringify(nested)).toContain(key);
    expect(nested).toEqual(copy);
  });

  it("drops credentials key case-insensitively and redacts secret-named fields", () => {
    const secretKey = ["api", "Key"].join("");
    const credentialsKey = ["Cred", "entials"].join("");
    const input = {
      [credentialsKey]: { token: secretFixture(["x", "y", "z"]) },
      parameters: {
        [secretKey]: secretFixture(["plain", "-", "value"]),
        nested: { action: "continue" },
      },
    };
    const redacted = redactJson(input) as Record<string, unknown>;
    expect(redacted).not.toHaveProperty(credentialsKey);
    const parameters = redacted.parameters as Record<string, unknown>;
    expect(parameters[secretKey]).toBe("[REDACTED]");
    expect(JSON.stringify(redacted)).not.toContain("plain-value");
    expect((parameters.nested as Record<string, unknown>).action).toBe("continue");
  });

  it("redacts known credential patterns and high-entropy assignments in strings", () => {
    const text = [
      `failed with ${GITHUB_TOKEN}`,
      `key ${OPENAI_SHAPE}`,
      `auth ${BEARER_TOKEN}`,
      `jwt ${JWT_SHAPE}`,
      KEYED_SECRET,
      ENTROPY_ASSIGNMENT,
    ].join(" | ");
    const redacted = redactText(text);
    for (const secret of [
      GITHUB_TOKEN,
      OPENAI_SHAPE,
      BEARER_TOKEN,
      JWT_SHAPE,
      "hunter2value",
      "a1b2c3d4e5f6g7h8i9j0k1l2",
    ]) {
      expect(redacted).not.toContain(secret);
    }
    expect(redacted).toContain("[REDACTED]");
    expect(redactText(redacted)).toBe(redacted);
    expect(redactText(null)).toBe("");
  });

  it("strips invisible characters, normalizes homoglyphs, and is non-throwing", () => {
    const hidden = secretFixture(["vis", "\u200Bible\u202E", " \u0430"]);
    const cleaned = sanitizeText(hidden);
    expect(cleaned).not.toMatch(/[\u200B-\u200F\u202A-\u202E]/);
    expect(cleaned).toContain("visible");
    expect(cleaned).toContain(" a");
    expect(sanitizeText(42)).toBe("");
    const redacted = redactJson({
      text: secretFixture(["ok", "\u200B", " ", GITHUB_TOKEN]),
    }) as { text: string };
    expect(redacted.text).not.toContain(GITHUB_TOKEN);
    expect(redacted.text).not.toContain("\u200B");
  });

  it("redacts JSON-embedded secret fields inside stored response body strings", () => {
    const jsonToken = secretFixture(["live", "secret", "token", "should", "redact"]);
    const body = `HTTP 429: {"token":"${jsonToken}"}`;
    const redacted = redactJson({ payload: { body } }) as {
      payload: { body: string };
    };
    expect(redacted.payload.body).toBe('HTTP 429: {"token":"[REDACTED]"}');
    expect(JSON.stringify(redacted)).not.toContain(jsonToken);
    expect(redactJson(redacted)).toEqual(redacted);

    const collectedValue = secretFixture([
      "live",
      "hidden",
      "value",
      "should",
      "redact",
    ]);
    const collectedBody = `HTTP 429: {"token":"${collectedValue}"}`;
    const secrets = collectSecretValues({ body: collectedBody });
    expect(secrets).toContain(collectedValue);
    expect(scrubSecretsInText(`echo ${collectedBody}`, secrets)).toBe(
      'echo HTTP 429: {"token":"[REDACTED]"}',
    );

    // Issue #509: escaped inner quotes must not truncate the collected secret.
    const escapedSemantic = secretFixture(["abc", '"', "defghijk"]);
    const escapedBody = `HTTP 429: {"token":${JSON.stringify(escapedSemantic)}}`;
    const escapedRedacted = redactJson({ payload: { body: escapedBody } }) as {
      payload: { body: string };
    };
    expect(escapedRedacted.payload.body).toBe(
      'HTTP 429: {"token":"[REDACTED]"}',
    );
    expect(escapedRedacted.payload.body).not.toContain("defghijk");
    expect(redactJson(escapedRedacted)).toEqual(escapedRedacted);
    const escapedSecrets = collectSecretValues({ body: escapedBody });
    expect(escapedSecrets).toContain(escapedSemantic);
    expect(scrubSecretsInText(`echo ${escapedBody}`, escapedSecrets)).toBe(
      'echo HTTP 429: {"token":"[REDACTED]"}',
    );

    // Issue #509 repair: a secret with both a literal backslash and a quote
    // must collect every unescape pass, not just the fully decoded value.
    const backslashQuoteSecret = secretFixture(["abc", "\\", '"', "defghijk"]);
    const backslashQuoteSemantic = secretFixture(["abc", '"', "defghijk"]);
    const backslashQuoteBody = `HTTP 429: {"token":${JSON.stringify(backslashQuoteSecret)}}`;
    const backslashRedacted = redactJson({
      payload: { body: backslashQuoteBody },
    }) as { payload: { body: string } };
    expect(backslashRedacted.payload.body).toBe(
      'HTTP 429: {"token":"[REDACTED]"}',
    );
    const backslashSecrets = collectSecretValues({ body: backslashQuoteBody });
    expect(backslashSecrets).toContain(backslashQuoteSecret);
    expect(backslashSecrets).toContain(backslashQuoteSemantic);
    expect(
      scrubSecretsInText(`echo ${backslashQuoteSecret}`, backslashSecrets),
    ).toBe("echo [REDACTED]");
    expect(
      scrubSecretsInText(`echo ${backslashQuoteSemantic}`, backslashSecrets),
    ).toBe("echo [REDACTED]");

    // Issue #509 repair: escaped-delimiter values must stop at their true
    // closing delimiter and preserve sibling fields in redaction and scrubbing.
    const doublySecret = secretFixture(["live", "secret", "token", "123"]);
    const doublyPlain = `{"token":"${doublySecret}","status":"failed","next":"retry"}`;
    const doublyBody = JSON.stringify(doublyPlain);
    const doublyExpected = JSON.stringify(
      '{"token":"[REDACTED]","status":"failed","next":"retry"}',
    );
    const doublyRedacted = redactJson({ payload: { body: doublyBody } }) as {
      payload: { body: string };
    };
    expect(doublyRedacted.payload.body).toBe(doublyExpected);
    expect(redactJson(doublyRedacted)).toEqual(doublyRedacted);
    const doublySecrets = collectSecretValues({ body: doublyBody });
    expect(doublySecrets).toContain(doublySecret);
    expect(scrubSecretsInText(doublyBody, doublySecrets)).toBe(doublyExpected);

    const doublyEscapedSecret = secretFixture(["abc", '"', "defghijk"]);
    const doublyEscapedPlain = `{"token":${JSON.stringify(doublyEscapedSecret)},"status":"failed"}`;
    const doublyEscapedBody = JSON.stringify(doublyEscapedPlain);
    const doublyEscapedExpected = JSON.stringify(
      '{"token":"[REDACTED]","status":"failed"}',
    );
    const doublyEscapedRedacted = redactJson({
      payload: { body: doublyEscapedBody },
    }) as { payload: { body: string } };
    expect(doublyEscapedRedacted.payload.body).toBe(doublyEscapedExpected);
    expect(redactJson(doublyEscapedRedacted)).toEqual(doublyEscapedRedacted);
    const doublyEscapedSecrets = collectSecretValues({
      body: doublyEscapedBody,
    });
    expect(doublyEscapedSecrets).toContain(doublyEscapedSecret);
    expect(
      scrubSecretsInText(doublyEscapedBody, doublyEscapedSecrets),
    ).toBe(doublyEscapedExpected);
  });

  it("redacts JSON idempotently and handles cycles without throwing", () => {
    const input = {
      credentials: { secret: "x" },
      error: `boom ${GITHUB_TOKEN}`,
      items: [{ text: KEYED_SECRET }],
    };
    const once = redactJson(input);
    expect(redactJson(once)).toEqual(once);
    expect(JSON.stringify(once)).not.toContain(GITHUB_TOKEN);
    expect(JSON.stringify(once)).not.toContain("hunter2value");

    const cyclic: Record<string, unknown> = { name: "node" };
    cyclic.self = cyclic;
    const safe = redactJson(cyclic) as Record<string, unknown>;
    expect(safe.name).toBe("node");
    expect(safe.self).toBe("[Circular]");
  });
});

describe("node timeline extraction", () => {
  it("extracts workflow-ordered nodes with name, type, status, counts, and error", () => {
    const execution = {
      id: "exec-1",
      data: {
        resultData: {
          runData: {
            "Fetch API": [
              {
                executionStatus: "error",
                error: { message: `request failed ${GITHUB_TOKEN}` },
                data: {
                  main: [[{ json: { id: 1 } }, { json: { id: 2 } }]],
                },
              },
            ],
            "Set Values": [
              {
                executionStatus: "success",
                data: { main: [[{ json: { id: 1 } }]] },
              },
            ],
          },
        },
      },
    };
    const workflow = {
      nodes: [
        { name: "Fetch API", type: "n8n-nodes-base.httpRequest" },
        { name: "Set Values", type: "n8n-nodes-base.set" },
        { name: "Unused Node", type: "n8n-nodes-base.noOp" },
      ],
    };
    const timeline = extractNodeTimeline(execution, workflow);
    expect(timeline).toHaveLength(3);
    expect(timeline[0]).toMatchObject({
      name: "Fetch API",
      type: "n8n-nodes-base.httpRequest",
      status: "error",
      items_in: 0,
      items_out: 2,
    });
    expect(timeline[0]?.error_message).toContain("request failed");
    expect(timeline[1]).toMatchObject({
      name: "Set Values",
      type: "n8n-nodes-base.set",
      status: "success",
      items_in: 2,
      items_out: 1,
      error_message: null,
    });
    expect(timeline[2]).toMatchObject({
      name: "Unused Node",
      type: "n8n-nodes-base.noOp",
      status: "not_run",
      items_in: 1,
      items_out: 0,
      error_message: null,
    });
  });

  it("supports explicit counts and array-shaped runData entries", () => {
    const explicit = extractNodeTimeline({
      data: {
        runData: {
          A: [
            {
              executionStatus: "success",
              items_in: 3,
              items_out: 7,
              data: {},
            },
          ],
        },
      },
    });
    expect(explicit).toEqual([
      {
        name: "A",
        type: "unknown",
        status: "success",
        items_in: 3,
        items_out: 7,
        error_message: null,
      },
    ]);

    const arrayShaped = extractNodeTimeline({
      data: {
        runData: [
          {
            nodeName: "Array Node",
            type: "n8n-nodes-base.code",
            status: "success",
            data: { main: [[{}, {}, {}]] },
          },
        ],
      },
    });
    expect(arrayShaped).toHaveLength(1);
    expect(arrayShaped[0]).toMatchObject({
      name: "Array Node",
      type: "n8n-nodes-base.code",
      status: "success",
      items_out: 3,
    });
  });

  it("falls back to workflow nodes as not_run and never throws on malformed input", () => {
    const workflowOnly = extractNodeTimeline(null, {
      nodes: [{ name: "Form", type: "n8n-nodes-base.formTrigger" }],
    });
    expect(workflowOnly).toEqual([
      {
        name: "Form",
        type: "n8n-nodes-base.formTrigger",
        status: "not_run",
        items_in: 0,
        items_out: 0,
        error_message: null,
      },
    ]);
    expect(extractNodeTimeline(null)).toEqual([]);
    expect(extractNodeTimeline({ data: { resultData: { runData: "bad" } } })).toEqual([]);
    expect(extractNodeTimeline("not-an-object", 42)).toEqual([]);
  });

  it("attaches an execution-level error to the last node when no node carries one", () => {
    const timeline = extractNodeTimeline({
      data: {
        resultData: {
          error: { message: "workflow crashed" },
          runData: {
            First: [{ executionStatus: "success", data: { main: [[{}]] } }],
          },
        },
      },
    });
    expect(timeline[0]).toMatchObject({
      name: "First",
      status: "error",
      error_message: "workflow crashed",
    });
  });
});

class MemoryArtifacts implements CaptureArtifactWriter {
  readonly files = new Map<string, CaptureArtifactInput>();
  readonly writes: CaptureArtifactInput[] = [];

  store(input: CaptureArtifactInput): unknown {
    this.files.set(`${input.tenantId}:${input.id}`, { ...input });
    this.writes.push({ ...input });
    return { key: `tenant/${input.tenantId}/${input.id}` };
  }
}

class MemoryCaptureRepository implements CapturePipelineRepository {
  readonly failures = new Map<string, CaptureFailureRecord>();
  readonly completions: CaptureCompletionInput[] = [];

  addFailure(overrides: Partial<CaptureFailureRecord> = {}): CaptureFailureRecord {
    const now = new Date().toISOString();
    const record: CaptureFailureRecord = {
      id: FAILURE_ID,
      tenantId: TENANT_A,
      instanceId: INSTANCE_ID,
      workflowId: null,
      executionId: "exec-1",
      status: "new",
      payload: {
        execution_id: "exec-1",
        error_message: `hook error ${GITHUB_TOKEN}`,
        execution: { error: { message: "boom" } },
      },
      errorMessage: `hook error ${GITHUB_TOKEN}`,
      artifactKey: `tenant/${TENANT_A}/${FAILURE_ID}`,
      payloadObjectKey: null,
      timeline: null,
      timelineObjectKey: null,
      executionObjectKey: null,
      workflowObjectKey: null,
      captureCompletedAt: null,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    };
    this.failures.set(record.id, record);
    return record;
  }

  async findFailure(tenantId: string, failureId: string): Promise<CaptureFailureRecord | null> {
    const record = this.failures.get(failureId);
    if (record === undefined || record.tenantId !== tenantId) return null;
    return { ...record };
  }

  async completeCapture(input: CaptureCompletionInput): Promise<boolean> {
    const row = this.failures.get(input.failureId);
    if (row === undefined || row.tenantId !== input.tenantId) return false;
    if (row.captureCompletedAt !== null) return false;
    if (row.status === "diagnosing" && row.payloadObjectKey !== null) return false;
    this.completions.push(input);
    row.status = "diagnosing";
    row.payload = input.payload;
    row.errorMessage = input.errorMessage;
    row.payloadObjectKey = input.payloadObjectKey;
    row.timeline = input.timeline;
    row.timelineObjectKey = input.timelineObjectKey;
    row.executionObjectKey = input.executionObjectKey;
    row.workflowObjectKey = input.workflowObjectKey;
    row.captureCompletedAt = new Date().toISOString();
    row.updatedAt = row.captureCompletedAt;
    return true;
  }
}

class FakeCaptureClient implements CaptureN8nClient {
  readonly executionCalls: string[] = [];
  readonly workflowCalls: string[] = [];
  execution: unknown;
  workflow: unknown;
  workflowError: Error | null = null;
  executionError: Error | null = null;

  constructor() {
    this.execution = {
      id: "exec-1",
      workflowId: "wf-1",
      status: "error",
      data: {
        resultData: {
          runData: {
            "HTTP Request": [
              {
                executionStatus: "error",
                error: { message: `fetch failed ${GITHUB_TOKEN}` },
                data: { main: [[{ json: { ok: false } }]] },
              },
            ],
          },
        },
      },
      credentials: { n8nApi: { id: "secret-cred" } },
    };
    this.workflow = {
      id: "wf-1",
      name: "Capture workflow",
      nodes: [
        {
          name: "HTTP Request",
          type: "n8n-nodes-base.httpRequest",
          parameters: {
            url: "https://api.example.test",
            credentials: { httpBasicAuth: { id: "cred-1" } },
          },
          credentials: { httpBasicAuth: { id: "cred-1" } },
        },
      ],
    };
  }

  async getExecution(executionId: string): Promise<unknown> {
    this.executionCalls.push(executionId);
    if (this.executionError !== null) throw this.executionError;
    return this.execution;
  }

  async getWorkflow(workflowId: string): Promise<unknown> {
    this.workflowCalls.push(workflowId);
    if (this.workflowError !== null) throw this.workflowError;
    return this.workflow;
  }
}

function makeCaptureHarness() {
  const repository = new MemoryCaptureRepository();
  const artifacts = new MemoryArtifacts();
  const client = new FakeCaptureClient();
  const failure = repository.addFailure();
  const service = createCaptureService({
    repository,
    artifacts,
    resolveClient: async () => client,
  });
  const job: CaptureJobInput = {
    failureId: failure.id,
    tenantId: TENANT_A,
    instanceId: INSTANCE_ID,
    executionId: "exec-1",
    artifactId: failure.id,
    artifactKey: `tenant/${TENANT_A}/${failure.id}`,
    workflowId: "wf-1",
  };
  return { repository, artifacts, client, failure, service, job };
}

function parseArtifact(input: CaptureArtifactInput): unknown {
  return JSON.parse(input.data) as unknown;
}

describe("capture pipeline service", () => {
  it("fetches execution and workflow, redacts artifacts, and completes once", async () => {
    const { repository, artifacts, client, failure, service, job } = makeCaptureHarness();
    const outcome = await service.capture(job);
    expect(outcome).toEqual({ status: "captured" });
    expect(client.executionCalls).toEqual(["exec-1"]);
    expect(client.workflowCalls).toEqual(["wf-1"]);
    expect(repository.completions).toHaveLength(1);

    const completion = repository.completions[0]!;
    expect(completion.payloadObjectKey).toBe(`tenant/${TENANT_A}/${failure.id}-payload`);
    expect(completion.timelineObjectKey).toBe(`tenant/${TENANT_A}/${failure.id}-timeline`);
    expect(completion.executionObjectKey).toBe(`tenant/${TENANT_A}/${failure.id}-execution`);
    expect(completion.workflowObjectKey).toBe(`tenant/${TENANT_A}/${failure.id}-workflow`);
    expect(completion.workflowId).toBe("wf-1");
    expect(completion.timeline).toHaveLength(1);
    expect(completion.timeline[0]).toMatchObject({
      name: "HTTP Request",
      type: "n8n-nodes-base.httpRequest",
      status: "error",
      items_out: 1,
    });
    expect(failure.status).toBe("diagnosing");
    expect(failure.payloadObjectKey).toBe(completion.payloadObjectKey);

    const storedIds = [...artifacts.files.keys()];
    expect(storedIds.sort()).toEqual(
      [
        `${TENANT_A}:${failure.id}`,
        `${TENANT_A}:${failure.id}-execution`,
        `${TENANT_A}:${failure.id}-payload`,
        `${TENANT_A}:${failure.id}-timeline`,
        `${TENANT_A}:${failure.id}-workflow`,
      ].sort(),
    );
    for (const artifact of artifacts.files.values()) {
      expect(artifact.data).not.toContain("credentials");
      expect(artifact.data).not.toContain(GITHUB_TOKEN);
      expect(artifact.contentType).toBe("application/json");
      parseArtifact(artifact);
    }
    const payloadArtifact = artifacts.files.get(`${TENANT_A}:${failure.id}-payload`);
    expect(payloadArtifact).toBeDefined();
    const payloadDoc = parseArtifact(payloadArtifact!) as Record<string, unknown>;
    expect(payloadDoc.timeline).toHaveLength(1);
    expect(JSON.stringify(payloadDoc.workflow)).toContain("Capture workflow");
    expect(completion.errorMessage ?? "").not.toContain(GITHUB_TOKEN);
  });

  it("redacts JSON-embedded secret fields in payload and execution artifacts", async () => {
    const { repository, artifacts, client, failure, service, job } = makeCaptureHarness();
    const embeddedSecret = secretFixture([
      "live",
      "secret",
      "token",
      "should",
      "redact",
    ]);
    const escapedSecret = secretFixture(["abc", '"', "defghijk"]);
    const body = `HTTP 429: {"token":"${embeddedSecret}","password":${JSON.stringify(escapedSecret)}}`;
    failure.payload = {
      execution_id: "exec-1",
      error_message: body,
      body,
      execution: { error: { message: body } },
    };
    failure.errorMessage = body;
    client.execution = {
      ...(client.execution as Record<string, unknown>),
      data: {
        resultData: {
          runData: {
            "HTTP Request": [
              {
                executionStatus: "error",
                error: { message: body },
                data: { main: [[{ json: { body } }]] },
              },
            ],
          },
        },
      },
    };

    expect(await service.capture(job)).toEqual({ status: "captured" });

    for (const artifact of artifacts.files.values()) {
      expect(artifact.data).not.toContain(embeddedSecret);
      expect(artifact.data).not.toContain(escapedSecret);
      expect(artifact.data).not.toContain('abc\\"defghijk');
      expect(artifact.data).not.toContain("defghijk");
      expect(parseArtifact(artifact)).toBeDefined();
    }
    const payloadDoc = parseArtifact(
      artifacts.files.get(`${TENANT_A}:${failure.id}-payload`)!,
    ) as { payload: { body: string } };
    expect(payloadDoc.payload.body).toBe(
      'HTTP 429: {"token":"[REDACTED]","password":"[REDACTED]"}',
    );
    const executionDoc = parseArtifact(
      artifacts.files.get(`${TENANT_A}:${failure.id}-execution`)!,
    ) as {
      data: {
        resultData: {
          runData: Record<string, Array<{ error: { message: string } }>>;
        };
      };
    };
    expect(executionDoc.data.resultData.runData["HTTP Request"]?.[0]?.error.message).toBe(
      'HTTP 429: {"token":"[REDACTED]","password":"[REDACTED]"}',
    );
    const completion = repository.completions[0]!;
    expect(completion.errorMessage).toBe(
      'HTTP 429: {"token":"[REDACTED]","password":"[REDACTED]"}',
    );
    expect(JSON.stringify(completion)).not.toContain(embeddedSecret);
    expect(JSON.stringify(completion)).not.toContain("defghijk");
  });

  it("returns already_captured on duplicate delivery without I/O or side effects", async () => {
    const { repository, artifacts, client, service, job } = makeCaptureHarness();
    expect(await service.capture(job)).toEqual({ status: "captured" });
    const writesAfterFirst = artifacts.writes.length;
    const callsAfterFirst = client.executionCalls.length;

    expect(await service.capture(job)).toEqual({ status: "already_captured" });
    expect(artifacts.writes).toHaveLength(writesAfterFirst);
    expect(client.executionCalls).toHaveLength(callsAfterFirst);
    expect(repository.completions).toHaveLength(1);
    expect(
      [...artifacts.files.keys()].filter((key) => key.endsWith("-timeline")),
    ).toHaveLength(1);
  });

  it("skips missing failures, tolerates workflow fetch failures, and propagates execution errors", async () => {
    const { repository, artifacts, client, service, job } = makeCaptureHarness();
    expect(
      await service.capture({ ...job, failureId: OTHER_FAILURE_ID }),
    ).toEqual({ status: "skipped", reason: "not_found" });

    client.workflowError = new Error("workflow unavailable");
    client.execution = {
      ...(client.execution as Record<string, unknown>),
      workflowData: {
        id: "wf-embedded",
        nodes: [{ name: "Embedded", type: "n8n-nodes-base.set" }],
      },
    };
    expect(await service.capture(job)).toEqual({ status: "captured" });
    const workflowArtifact = artifacts.files.get(`${TENANT_A}:${job.failureId}-workflow`);
    expect(workflowArtifact).toBeDefined();
    expect(parseArtifact(workflowArtifact!)).toMatchObject({ id: "wf-embedded" });
    expect(repository.completions).toHaveLength(1);

    const second = makeCaptureHarness();
    second.client.executionError = new Error("n8n execution unavailable");
    await expect(second.service.capture(second.job)).rejects.toThrow(
      "n8n execution unavailable",
    );
    expect(second.repository.completions).toHaveLength(0);
  });

  it("throws when the instance client cannot be resolved", async () => {
    const { repository, artifacts, failure } = makeCaptureHarness();
    const service = createCaptureService({
      repository,
      artifacts,
      resolveClient: async () => null,
    });
    await expect(
      service.capture({
        failureId: failure.id,
        tenantId: TENANT_A,
        instanceId: INSTANCE_ID,
        executionId: "exec-1",
        artifactId: failure.id,
        artifactKey: failure.artifactKey ?? "",
      }),
    ).rejects.toThrow(/client unavailable/);
  });
});

describe("capture job parsing and worker adapter", () => {
  it("normalizes snake_case aliases and derives artifact key/ids", () => {
    const parsed = parseCaptureJobData({
      failure_id: FAILURE_ID,
      tenant_id: TENANT_A,
      instance_id: INSTANCE_ID,
      execution_id: 987,
      workflow_id: "wf-9",
      idempotencyKey: "ignored",
    });
    expect(parsed).toEqual({
      failureId: FAILURE_ID,
      tenantId: TENANT_A,
      instanceId: INSTANCE_ID,
      executionId: "987",
      artifactId: FAILURE_ID,
      artifactKey: `tenant/${TENANT_A}/${FAILURE_ID}`,
      workflowId: "wf-9",
    });

    const withKey = parseCaptureJobData({
      failureId: FAILURE_ID,
      tenantId: TENANT_A,
      instanceId: INSTANCE_ID,
      executionId: "exec-2",
      artifactKey: `tenant/${TENANT_A}/${FAILURE_ID}`,
    });
    expect(withKey.artifactId).toBe(FAILURE_ID);
  });

  it("rejects malformed job data", () => {
    expect(() => parseCaptureJobData(null)).toThrow(/object/);
    expect(() => parseCaptureJobData({ tenantId: TENANT_A })).toThrow(/failureId/);
    expect(() =>
      parseCaptureJobData({ failureId: FAILURE_ID, tenantId: TENANT_A }),
    ).toThrow(/instanceId/);
  });

  it("handler parses jobs, invokes capture, and throws on invalid data", async () => {
    const captured: CaptureJobInput[] = [];
    const service: CaptureService = {
      async capture(job) {
        captured.push(job);
        return { status: "captured" };
      },
    };
    const handler = createCaptureJobHandler(service);
    const job = {
      id: "job-1",
      name: CAPTURE_QUEUE,
      retryCount: 0,
      data: {
        failureId: FAILURE_ID,
        tenantId: TENANT_A,
        instanceId: INSTANCE_ID,
        executionId: "exec-7",
      },
    } as unknown as MetadataJob;
    await handler([job]);
    expect(captured).toHaveLength(1);
    expect(captured[0]).toMatchObject({ failureId: FAILURE_ID, executionId: "exec-7" });

    const invalid = { ...job, data: { failureId: FAILURE_ID } } as MetadataJob;
    await expect(handler([invalid])).rejects.toThrow(/tenantId/);
    expect(captured).toHaveLength(1);
  });

  it("registers the capture consumer only when a handler is provided", () => {
    const store: QueueStore = {
      async claimIdempotencyKey() {
        return true;
      },
      async recordSideEffect() {
        return true;
      },
      async recordDeadLetter() {
        return true;
      },
    };
    const withoutCapture = createConsumers(store);
    expect(withoutCapture.some((consumer) => consumer.queue === CAPTURE_QUEUE)).toBe(false);
    const handler = createCaptureJobHandler({
      async capture() {
        return { status: "captured" };
      },
    });
    const withCapture = createConsumers(store, { capture: handler });
    expect(withCapture.find((consumer) => consumer.queue === CAPTURE_QUEUE)?.handler).toBe(
      handler,
    );
  });
});

class FakeAuthService implements AuthService {
  async login(_input: LoginInput): Promise<LoginResult | null> {
    return null;
  }

  async verifySession(token: string): Promise<AuthContext | null> {
    if (token !== TOKEN_A) return null;
    return { tenantId: TENANT_A, userId: USER_A, role: "owner" };
  }

  async logout(_token: string, _tenantId: string): Promise<void> {}
}

const instancesStub: InstanceService = {
  async create() {
    throw new Error("unused");
  },
  async list() {
    return [];
  },
  async get() {
    return null;
  },
  async rotateKey() {
    return null;
  },
  async disconnect() {
    return null;
  },
  async authenticateHook(): Promise<HookAuthResult> {
    return { status: "not_found" };
  },
};

const captureStub = {
  maxPayloadBytes: 1024,
  async capture() {
    return { status: "not_found" as const };
  },
};

describe("failure detail route", () => {
  const root = mkdtempSync(join(tmpdir(), "kintsugi-pipeline-route-"));
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function makeApp() {
    const record: CaptureFailureRecord = {
      id: FAILURE_ID,
      tenantId: TENANT_A,
      instanceId: INSTANCE_ID,
      workflowId: null,
      executionId: "exec-1",
      status: "diagnosing",
      payload: { execution_id: "exec-1" },
      errorMessage: "redacted error",
      artifactKey: `tenant/${TENANT_A}/${FAILURE_ID}`,
      payloadObjectKey: `tenant/${TENANT_A}/${FAILURE_ID}-payload`,
      timeline: [
        {
          name: "HTTP Request",
          type: "n8n-nodes-base.httpRequest",
          status: "error",
          items_in: 0,
          items_out: 1,
          error_message: "redacted error",
        },
      ],
      timelineObjectKey: `tenant/${TENANT_A}/${FAILURE_ID}-timeline`,
      executionObjectKey: `tenant/${TENANT_A}/${FAILURE_ID}-execution`,
      workflowObjectKey: null,
      captureCompletedAt: "2026-01-02T03:04:05.000Z",
      createdAt: "2026-01-02T03:04:05.000Z",
      updatedAt: "2026-01-02T03:04:06.000Z",
    };
    const repository: FailureRepository = {
      async list() {
        return [];
      },
      async findDetail(tenantId: string, id: string) {
        if (tenantId !== TENANT_A || id !== record.id) return null;
        return {
          ...record,
          diagnosis: null,
          patches: [],
          replays: [],
          auditEvents: [],
        };
      },
      async applyStatusTransition() {
        return { status: "not_found" };
      },
    };
    return createApp({
      auth: new FakeAuthService(),
      artifacts: new ArtifactStore({ root }),
      instances: instancesStub,
      capture: captureStub,
      failures: createFailureService({ repository }),
    });
  }

  it("requires a session and returns the tenant-scoped detail row", async () => {
    const app = makeApp();
    const unauthorized = await app.request(`/api/failures/${FAILURE_ID}`);
    expect(unauthorized.status).toBe(401);

    const response = await app.request(`/api/failures/${FAILURE_ID}`, {
      headers: { cookie: `kintsugi_session=${TOKEN_A}` },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      id: FAILURE_ID,
      tenant_id: TENANT_A,
      status: "diagnosing",
      payload_object_key: `tenant/${TENANT_A}/${FAILURE_ID}-payload`,
    });
    expect(body.timeline).toEqual([
      expect.objectContaining({
        name: "HTTP Request",
        type: "n8n-nodes-base.httpRequest",
        status: "error",
        items_out: 1,
      }),
    ]);
  });

  it("returns JSON 404 for malformed, unknown, and cross-tenant ids", async () => {
    const app = makeApp();
    const headers = { cookie: `kintsugi_session=${TOKEN_A}` };
    for (const path of [
      "/api/failures/not-a-uuid",
      `/api/failures/${OTHER_FAILURE_ID}`,
      "/api/failures/00000000-0000-4000-8000-000000000000",
    ]) {
      const response = await app.request(path, { headers });
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "not_found" });
    }
  });
});
