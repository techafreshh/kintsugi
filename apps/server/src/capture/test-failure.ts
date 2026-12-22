/**
 * Authenticated test-failure intake (issue #107): creates one synthetic Error
 * Trigger capture for an active tenant instance through the shared capture
 * intake seam. Used by the Instances page's "Send test failure" action once
 * the one-time webhook secret is no longer in browser state.
 */
import { randomUUID } from "node:crypto";
import { intakeCapture, type CaptureIntakeDeps } from "./intake.js";
import {
  buildTestFailurePayload,
  TEST_FAILURE_EXECUTION_PREFIX,
  TEST_FAILURE_MESSAGE,
  TEST_FAILURE_WORKFLOW_ID,
} from "./test-failure-payload.js";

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
  create(
    tenantId: string,
    instanceId: string,
    actor?: string | null,
  ): Promise<TestFailureResult>;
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
      actor?: string | null,
    ): Promise<TestFailureResult> {
      const instance = await resolveInstance(tenantId, instanceId);
      if (instance === null || instance.tenantId !== tenantId) {
        return { status: "not_found" };
      }
      if (instance.status !== "active") return { status: "inactive" };

      const auditActor =
        typeof actor === "string" && actor.trim() !== "" ? actor.trim() : "api";
      const executionId = `${TEST_FAILURE_EXECUTION_PREFIX}${generateId()}`;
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
          audit: {
            actor: auditActor,
            action: "test_failure_created",
            payload: {
              synthetic: true,
              action: "create_test_failure",
              event: "test_failure_created",
              stage: "capture",
              actor: auditActor,
            },
          },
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
