/**
 * Authenticated test-failure intake (issue #107): creates one synthetic Error
 * Trigger capture for an active tenant instance through the shared capture
 * intake seam. Used by the Instances page's "Send test failure" action once
 * the one-time webhook secret is no longer in browser state.
 */
import { randomUUID } from "node:crypto";
import { intakeCapture, type CaptureIntakeDeps } from "./intake.js";

export const TEST_FAILURE_WORKFLOW_ID = "kintsugi-test-failure";
export const TEST_FAILURE_MESSAGE =
  "Kintsugi test failure triggered from the Instances page";

export interface TestFailureInstance {
  id: string;
  tenantId: string;
  status: string;
}

export type TestFailureInstanceResolver = (
  tenantId: string,
  instanceId: string,
) => Promise<TestFailureInstance | null>;

export interface TestFailureInstanceSource {
  get(
    tenantId: string,
    instanceId: string,
  ): Promise<TestFailureInstance | null>;
}

export interface TestFailureServiceOptions extends CaptureIntakeDeps {
  resolveInstance?: TestFailureInstanceResolver;
  instances?: TestFailureInstanceSource;
  generateId?: () => string;
  now?: () => Date;
}

export type TestFailureResult =
  | { status: "ok"; failureId: string; created: boolean }
  | { status: "not_found" }
  | { status: "inactive" };

export interface TestFailureService {
  create(tenantId: string, instanceId: string): Promise<TestFailureResult>;
}

/** Synthetic Error Trigger payload with a unique `kintsugi-test-<id>` execution. */
export function buildTestFailurePayload(
  executionId: string,
  at: Date = new Date(),
): Record<string, unknown> {
  const timestamp = at.toISOString();
  return {
    execution_id: executionId,
    workflow_id: TEST_FAILURE_WORKFLOW_ID,
    workflow_name: "Kintsugi test failure",
    error_message: TEST_FAILURE_MESSAGE,
    execution: {
      id: executionId,
      workflowId: TEST_FAILURE_WORKFLOW_ID,
      error: { message: TEST_FAILURE_MESSAGE },
      stoppedAt: timestamp,
    },
    triggered_at: timestamp,
  };
}

export function createTestFailureService(
  options: TestFailureServiceOptions,
): TestFailureService {
  const { repository, artifacts, enqueue, linkRecurrence } = options;
  const instances = options.instances;
  const resolveInstance: TestFailureInstanceResolver =
    options.resolveInstance ??
    (instances === undefined
      ? () => Promise.resolve(null)
      : (tenantId, instanceId) => instances.get(tenantId, instanceId));
  const generateId = options.generateId ?? (() => randomUUID());
  const now = options.now ?? (() => new Date());

  return {
    async create(
      tenantId: string,
      instanceId: string,
    ): Promise<TestFailureResult> {
      const instance = await resolveInstance(tenantId, instanceId);
      if (instance === null || instance.tenantId !== tenantId) {
        return { status: "not_found" };
      }
      if (instance.status !== "active") return { status: "inactive" };

      const executionId = `kintsugi-test-${generateId()}`;
      const payload = buildTestFailurePayload(executionId, now());
      const intake = await intakeCapture(
        {
          repository,
          artifacts,
          enqueue,
          ...(linkRecurrence === undefined ? {} : { linkRecurrence }),
        },
        {
          tenantId: instance.tenantId,
          instanceId: instance.id,
          executionId,
          rawBody: JSON.stringify(payload),
          payload,
          workflowId: TEST_FAILURE_WORKFLOW_ID,
          errorMessage: TEST_FAILURE_MESSAGE,
          generateId,
        },
      );
      return {
        status: "ok",
        failureId: intake.failureId,
        created: intake.created,
      };
    },
  };
}
