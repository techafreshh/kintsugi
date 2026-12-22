/**
 * Persisted artifact content-type sidecars (issue #373): each artifact keeps
 * its caller-supplied media type at `tenant/<tenantId>/.meta/<artifactId>`
 * with the same canonical containment guarantees as artifact files.
 */
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { ARTIFACT_KEY_PREFIX, isSafeArtifactSegment } from "./keys.js";
import { isWithin, resolveContainedArtifactDirectory } from "./paths.js";

export const DEFAULT_CONTENT_TYPE = "application/octet-stream";
export const ARTIFACT_METADATA_DIR = ".meta";

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** Returns the trimmed media type, or the default when blank/unsafe. */
export function normalizeContentType(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_CONTENT_TYPE;
  const trimmed = value.trim();
  if (trimmed === "" || CONTROL_CHARS.test(trimmed)) return DEFAULT_CONTENT_TYPE;
  return trimmed;
}

function realpathOrNull(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

function metadataDirectoryPath(root: string, tenantId: string): string | null {
  if (!isSafeArtifactSegment(tenantId)) return null;
  const dir = resolve(root, ARTIFACT_KEY_PREFIX, tenantId, ARTIFACT_METADATA_DIR);
  return isWithin(root, dir) ? dir : null;
}

function metadataFilePath(
  root: string,
  tenantId: string,
  artifactId: string,
): string | null {
  if (!isSafeArtifactSegment(tenantId) || !isSafeArtifactSegment(artifactId)) {
    return null;
  }
  const filePath = resolve(
    root,
    ARTIFACT_KEY_PREFIX,
    tenantId,
    ARTIFACT_METADATA_DIR,
    artifactId,
  );
  return isWithin(root, filePath) ? filePath : null;
}

function expectedMetadataDir(realRoot: string, tenantId: string): string {
  return join(realRoot, ARTIFACT_KEY_PREFIX, tenantId, ARTIFACT_METADATA_DIR);
}

function expectedMetadataFile(
  realRoot: string,
  tenantId: string,
  artifactId: string,
): string {
  return join(expectedMetadataDir(realRoot, tenantId), artifactId);
}

/** Reads one artifact's persisted media type, defaulting when absent/unsafe. */
export function readContentType(
  root: string,
  tenantId: string,
  artifactId: string,
): string {
  const filePath = metadataFilePath(root, tenantId, artifactId);
  if (filePath === null) return DEFAULT_CONTENT_TYPE;
  try {
    const stats = lstatSync(filePath);
    if (stats.isSymbolicLink() || !stats.isFile()) return DEFAULT_CONTENT_TYPE;
    const realRoot = realpathOrNull(root);
    const realFile = realpathOrNull(filePath);
    if (realRoot === null || realFile === null) return DEFAULT_CONTENT_TYPE;
    if (realFile !== expectedMetadataFile(realRoot, tenantId, artifactId)) {
      return DEFAULT_CONTENT_TYPE;
    }
    const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return DEFAULT_CONTENT_TYPE;
    }
    return normalizeContentType((parsed as { contentType?: unknown }).contentType);
  } catch {
    return DEFAULT_CONTENT_TYPE;
  }
}

/** Persists one artifact's media type; throws when containment is violated. */
export function writeContentType(
  root: string,
  tenantId: string,
  artifactId: string,
  contentType: unknown,
): void {
  const metaDir = metadataDirectoryPath(root, tenantId);
  const filePath = metadataFilePath(root, tenantId, artifactId);
  if (metaDir === null || filePath === null) {
    throw new Error("artifact metadata path escapes root");
  }
  if (resolveContainedArtifactDirectory(root, tenantId) === null) {
    throw new Error("artifact metadata path escapes root");
  }
  const realRoot = realpathOrNull(root);
  if (realRoot === null) {
    throw new Error("artifact metadata path escapes root");
  }
  const expectedDir = expectedMetadataDir(realRoot, tenantId);
  try {
    const dirStats = lstatSync(metaDir);
    if (dirStats.isSymbolicLink() || !dirStats.isDirectory()) {
      throw new Error("artifact metadata path escapes root");
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    mkdirSync(metaDir, { recursive: true });
  }
  const realDir = realpathOrNull(metaDir);
  if (realDir === null || realDir !== expectedDir) {
    throw new Error("artifact metadata path escapes root");
  }
  try {
    const existing = lstatSync(filePath);
    if (existing.isSymbolicLink() || !existing.isFile()) {
      throw new Error("artifact metadata path escapes root");
    }
    const realFile = realpathOrNull(filePath);
    if (
      realFile === null ||
      realFile !== expectedMetadataFile(realRoot, tenantId, artifactId)
    ) {
      throw new Error("artifact metadata path escapes root");
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  writeFileSync(
    filePath,
    JSON.stringify({ contentType: normalizeContentType(contentType) }),
    "utf8",
  );
}

/** Removes one artifact's sidecar best-effort; never follows symlinks. */
export function deleteContentType(
  root: string,
  tenantId: string,
  artifactId: string,
): void {
  const filePath = metadataFilePath(root, tenantId, artifactId);
  if (filePath === null) return;
  try {
    const stats = lstatSync(filePath);
    if (stats.isSymbolicLink() || !stats.isFile()) return;
    const realRoot = realpathOrNull(root);
    const realFile = realpathOrNull(filePath);
    if (realRoot === null || realFile === null) return;
    if (realFile !== expectedMetadataFile(realRoot, tenantId, artifactId)) return;
    unlinkSync(filePath);
  } catch {
    // Best-effort cleanup: the artifact file has already been removed.
  }
}
