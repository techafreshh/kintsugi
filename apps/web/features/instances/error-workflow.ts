/**
 * Web instances adapter for the canonical shared n8n Error Workflow contract
 * (issue #367). Re-exports `@kintsugi/shared` so the server domain and web
 * feature cannot drift.
 */

export {
  buildErrorWorkflow,
  ERROR_WORKFLOW_FILENAME,
  ERROR_WORKFLOW_NAME,
  ERROR_WORKFLOW_SECRET_PLACEHOLDER,
  ERROR_WORKFLOW_TOKEN_PLACEHOLDER,
  ERROR_TRIGGER_NODE_NAME,
  errorWorkflowFilename,
  HTTP_REQUEST_NODE_NAME,
  serializeErrorWorkflow,
} from "@kintsugi/shared";
