/**
 * Compatibility re-export (issue #195): secret collection and scrubbing live
 * in security/secrets.ts; this path stays importable for existing callers.
 */
export {
  collectSecretValues,
  scrubSecretsDeep,
  scrubSecretsInText,
} from "../security/secrets.js";
