/**
 * Artifact path containment (issue #173): every existing artifact path must
 * canonicalize to its exact expected location under the configured root, so a
 * symlinked tenant directory or artifact file can never escape the root or
 * alias another tenant's directory.
 */
import { realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { ARTIFACT_KEY_PREFIX, isSafeArtifactSegment } from "./keys.js";

/** True when `candidate` is strictly beneath `root` lexically. */
export function isWithin(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

/** Lexical tenant directory path, or null when any segment is invalid. */
export function artifactDirectoryPath(root: string, tenantId: unknown): string | null {
  if (!isSafeArtifactSegment(tenantId)) return null;
  const dir = resolve(root, ARTIFACT_KEY_PREFIX, tenantId);
  return isWithin(root, dir) ? dir : null;
}

/** Lexical artifact file path, or null when any segment is invalid. */
export function artifactFilePath(
  root: string,
  tenantId: unknown,
  artifactId: unknown,
): string | null {
  if (!isSafeArtifactSegment(tenantId) || !isSafeArtifactSegment(artifactId)) {
    return null;
  }
  const filePath = resolve(root, ARTIFACT_KEY_PREFIX, tenantId, artifactId);
  return isWithin(root, filePath) ? filePath : null;
}

function realpathOrNull(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/** Tenant directory path when its canonical path matches the expected layout. */
export function resolveContainedArtifactDirectory(
  root: string,
  tenantId: string,
): string | null {
  const dir = artifactDirectoryPath(root, tenantId);
  if (dir === null) return null;
  const realRoot = realpathOrNull(root);
  const realDir = realpathOrNull(dir);
  if (realRoot === null || realDir === null) return null;
  return realDir === join(realRoot, ARTIFACT_KEY_PREFIX, tenantId) ? dir : null;
}

/** Artifact file path when its canonical path matches the expected layout. */
export function resolveContainedArtifactFile(
  root: string,
  tenantId: string,
  artifactId: string,
): string | null {
  const filePath = artifactFilePath(root, tenantId, artifactId);
  if (filePath === null) return null;
  const realRoot = realpathOrNull(root);
  const realFile = realpathOrNull(filePath);
  if (realRoot === null || realFile === null) return null;
  const expected = join(realRoot, ARTIFACT_KEY_PREFIX, tenantId, artifactId);
  return realFile === expected ? filePath : null;
}
