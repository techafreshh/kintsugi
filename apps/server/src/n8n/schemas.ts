/**
 * Zod response schemas for the v2 n8n client. Objects are loose so unknown
 * fields from newer n8n versions survive, while identity/shape fields the
 * pipeline relies on are required. Numeric IDs normalize to strings.
 */
import { z } from "zod";

const idSchema = z
  .union([
    z.string().min(1),
    z.number().refine((value) => Number.isFinite(value), {
      message: "Expected a finite id",
    }),
  ])
  .transform((value) => String(value));

/** `GET /api/v1/executions/{id}?includeData=true`. */
export const executionSchema = z.looseObject({
  id: idSchema,
  data: z.record(z.string(), z.unknown()),
  status: z.string().optional(),
  workflowId: idSchema.optional(),
  workflowVersionId: z.string().nullable().optional(),
  mode: z.string().optional(),
  finished: z.boolean().optional(),
  startedAt: z.string().nullable().optional(),
  stoppedAt: z.string().nullable().optional(),
  dataTooLargeToDisplay: z.boolean().optional(),
  jsonSizeBytes: z.number().optional(),
});

export type Execution = z.infer<typeof executionSchema>;

/** Tolerant execution summary used by `GET /api/v1/executions`. */
export const executionSummarySchema = z.looseObject({
  id: idSchema,
  workflowId: idSchema.optional(),
  status: z.string().optional(),
  mode: z.string().optional(),
  finished: z.boolean().optional(),
  startedAt: z.string().nullable().optional(),
  stoppedAt: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  retryOf: idSchema.nullable().optional(),
});

export type ExecutionSummary = z.infer<typeof executionSummarySchema>;

/** Accepts standard `{data, nextCursor}` plus array/`executions` aliases. */
export const executionsListSchema = z.union([
  z.array(executionSummarySchema).transform((data) => ({ data, nextCursor: null })),
  z.looseObject({
    data: z.array(executionSummarySchema),
    nextCursor: z.string().nullable().optional(),
  }),
  z
    .looseObject({ executions: z.array(executionSummarySchema) })
    .transform((value) => ({
      data: value.executions,
      nextCursor: null,
    })),
]);

export type ExecutionsList = z.infer<typeof executionsListSchema>;

/** Workflow shape shared by get/update responses. */
export const workflowSchema = z.looseObject({
  id: idSchema,
  name: z.string().optional(),
  description: z.string().nullable().optional(),
  active: z.boolean().optional(),
  activeVersionId: z.string().nullable().optional(),
  versionId: z.string().min(1).optional(),
  versionCounter: z.number().optional(),
  isArchived: z.boolean().optional(),
  triggerCount: z.number().optional(),
  nodes: z.array(z.unknown()).optional(),
  connections: z.record(z.string(), z.unknown()).optional(),
  settings: z.unknown().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});

export type Workflow = z.infer<typeof workflowSchema>;

/** Update bodies pass through as JSON; callers may send partial workflows. */
export type WorkflowUpdatePayload = Record<string, unknown>;

export const PUBLICATION_STATUSES = [
  "in_progress",
  "published",
  "partial",
  "failed",
  "not_published",
] as const;

/** `GET /api/v1/workflows/{id}/publication-status`. */
export const publicationStatusSchema = z.looseObject({
  status: z.enum(PUBLICATION_STATUSES),
  versionId: z.string().nullable().optional(),
  liveVersionId: z.string().nullable().optional(),
  pendingVersionId: z.string().nullable().optional(),
  errorMessage: z.string().nullable().optional(),
  triggers: z
    .array(
      z.looseObject({
        nodeId: z.string(),
        status: z.enum(["activated", "failed"]),
        errorMessage: z.string().nullable().optional(),
      }),
    )
    .optional(),
});

export type PublicationStatus = z.infer<typeof publicationStatusSchema>;

const workflowHistoryEntrySchema = z.looseObject({
  versionId: z.string().min(1),
  workflowId: idSchema.optional(),
  authors: z.string().optional(),
  name: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});

/** `GET /api/v1/workflows/{id}/history`. */
export const workflowHistorySchema = z.looseObject({
  data: z.array(workflowHistoryEntrySchema),
  nextCursor: z.string().nullable().optional(),
});

export type WorkflowHistoryEntry = z.infer<typeof workflowHistoryEntrySchema>;
export type WorkflowHistory = z.infer<typeof workflowHistorySchema>;

/** `GET /api/v1/workflows/{id}/versions/{versionId}`. */
export const workflowVersionSchema = z.looseObject({
  versionId: z.string().min(1),
  workflowId: idSchema.optional(),
  nodes: z.array(z.unknown()).optional(),
  connections: z.record(z.string(), z.unknown()).optional(),
  authors: z.string().optional(),
  name: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});

export type WorkflowVersion = z.infer<typeof workflowVersionSchema>;

/** `POST /api/v1/workflows/{id}/publish` request payload. */
export const publishWorkflowInputSchema = z.object({
  versionId: z.string().min(1),
  name: z.string().optional(),
  description: z.string().optional(),
  idempotencyKey: z.string().optional(),
});

export type PublishWorkflowInput = z.input<
  typeof publishWorkflowInputSchema
>;
export type PublishWorkflowBody = Omit<PublishWorkflowInput, "idempotencyKey">;

/** Publish responses are loose so minimal 200 fixtures validate. */
export const publishWorkflowResultSchema = z.looseObject({
  id: idSchema.optional(),
  name: z.string().optional(),
  description: z.string().nullable().optional(),
  active: z.boolean().optional(),
  activeVersionId: z.string().nullable().optional(),
  versionId: z.string().min(1).optional(),
  versionCounter: z.number().optional(),
  nodes: z.array(z.unknown()).optional(),
  connections: z.record(z.string(), z.unknown()).optional(),
  settings: z.unknown().optional(),
});

export type PublishWorkflowResult = z.infer<
  typeof publishWorkflowResultSchema
>;

export const TEST_RUN_STATUSES = [
  "new",
  "running",
  "completed",
  "error",
  "cancelled",
] as const;

/**
 * Tolerant evaluation test-run response: real n8n returns identity/status
 * fields, while minimal fakes may return only `{id, status}` or a direct
 * replay report, so every field stays optional and unknown fields survive.
 */
export const testRunSchema = z.looseObject({
  id: idSchema.optional(),
  workflowId: idSchema.optional(),
  status: z.string().optional(),
  state: z.string().optional(),
  outcome: z.string().optional(),
  finalResult: z.string().nullable().optional(),
  result: z.unknown().optional(),
  passed: z.boolean().optional(),
  ok: z.boolean().optional(),
  success: z.boolean().optional(),
  assertions: z.array(z.unknown()).optional(),
  metrics: z.unknown().optional(),
  errorCode: z.string().nullable().optional(),
  error_code: z.string().nullable().optional(),
  errorDetails: z.unknown().optional(),
  error_details: z.unknown().optional(),
  testCaseCount: z.number().optional(),
  runAt: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
  completedAt: z.string().nullable().optional(),
});

export type TestRun = z.infer<typeof testRunSchema>;

/** `GET /api/v1/workflows/{id}/test-runs` collection response. */
export const testRunsListSchema = z.looseObject({
  data: z.array(testRunSchema),
  nextCursor: z.string().nullable().optional(),
});

export type TestRunsList = z.infer<typeof testRunsListSchema>;
