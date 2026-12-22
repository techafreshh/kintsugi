/**
 * Local-volume artifact adapter (issue #88): files live under the configured
 * root at `tenant/<tenantId>/<artifactId>`; metadata never exposes absolute
 * filesystem paths.
 */
import {
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
  type ReadStream,
  type Stats,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  ARTIFACT_KEY_PREFIX,
  assertSafeArtifactSegment,
  buildArtifactKey,
  generateArtifactId,
  isSafeArtifactSegment,
  parseArtifactKey,
} from "./keys.js";
import {
  parseRetentionDays,
  resolveArtifactsDir,
  resolveRetentionDays,
  type ArtifactEnv,
} from "./config.js";
import {
  artifactFilePath,
  resolveContainedArtifactDirectory,
  resolveContainedArtifactFile,
} from "./paths.js";
import {
  DEFAULT_CONTENT_TYPE,
  deleteContentType,
  normalizeContentType,
  readContentType,
  writeContentType,
} from "./metadata.js";

export { DEFAULT_CONTENT_TYPE } from "./metadata.js";

export interface StoredArtifact {
  id: string;
  key: string;
  objectKey: string;
  tenantId: string;
  size: number;
  contentType: string;
  createdAt: string;
}

export interface OpenArtifact extends StoredArtifact {
  stream: ReadStream;
}

export interface ArtifactWithData extends StoredArtifact {
  data: Buffer;
}

export interface ArtifactStoreOptions {
  root?: string;
  dir?: string;
  baseDir?: string;
  artifactsDir?: string;
  artifacts_dir?: string;
  env?: ArtifactEnv;
  retentionDays?: number | string;
  days?: number | string;
}

export type ArtifactStoreInput = string | ArtifactStoreOptions | ArtifactEnv | undefined;

export interface StoreArtifactOptions {
  id?: string;
  artifactId?: string;
  artifact_id?: string;
  contentType?: string;
  content_type?: string;
  createdAt?: Date | string | number;
  created_at?: Date | string | number;
}

export interface StoreArtifactObjectInput extends StoreArtifactOptions {
  tenantId?: string;
  tenant_id?: string;
  data?: unknown;
  body?: unknown;
  content?: unknown;
  bytes?: unknown;
  payload?: unknown;
}

interface ResolvedStoreConfig {
  root: string;
  retentionDays: number;
}

const OPTION_KEYS = [
  "root",
  "dir",
  "baseDir",
  "artifactsDir",
  "artifacts_dir",
  "env",
  "retentionDays",
  "days",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStoreOptions(value: Record<string, unknown>): boolean {
  return OPTION_KEYS.some((key) => key in value);
}

function firstTrimmedString(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return undefined;
}

function resolveStoreConfig(input: ArtifactStoreInput): ResolvedStoreConfig {
  if (typeof input === "string") {
    const root = resolve(process.cwd(), input);
    return { root, retentionDays: resolveRetentionDays(process.env) };
  }
  if (input === undefined) {
    return {
      root: resolveArtifactsDir(process.env),
      retentionDays: resolveRetentionDays(process.env),
    };
  }
  if (!isRecord(input)) {
    return {
      root: resolveArtifactsDir(process.env),
      retentionDays: resolveRetentionDays(process.env),
    };
  }
  // A bare ProcessEnv-shaped object is treated as env, not as store options.
  const envOnly = !isStoreOptions(input);
  const env = envOnly
    ? Object.keys(input).length > 0
      ? (input as ArtifactEnv)
      : process.env
    : ((input.env as ArtifactEnv | undefined) ?? process.env);
  const roots = input as Record<string, unknown>;
  const configuredRoot = firstTrimmedString(roots, [
    "root",
    "dir",
    "baseDir",
    "artifactsDir",
    "artifacts_dir",
  ]);
  const root =
    configuredRoot !== undefined
      ? resolve(process.cwd(), configuredRoot)
      : resolveArtifactsDir(env);
  const explicitDays =
    parseRetentionDays(roots.retentionDays) ?? parseRetentionDays(roots.days);
  return {
    root,
    retentionDays: explicitDays ?? resolveRetentionDays(env),
  };
}

/** Creates an artifact store from a root string, options object, or env. */
export function createArtifactStore(input?: ArtifactStoreInput): ArtifactStore {
  return new ArtifactStore(input);
}

function toBuffer(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (typeof value === "string") return Buffer.from(value, "utf8");
  if (value === undefined || value === null) return Buffer.alloc(0);
  const json = JSON.stringify(value);
  return Buffer.from(json === undefined ? "" : json, "utf8");
}

function toDate(value: unknown): Date | undefined {
  if (value === undefined || value === null) return undefined;
  const date =
    value instanceof Date
      ? value
      : typeof value === "number" || typeof value === "string"
        ? new Date(value)
        : null;
  if (date === null || Number.isNaN(date.getTime())) {
    throw new Error("invalid artifact createdAt");
  }
  return date;
}

function metadataFromStat(
  tenantId: string,
  artifactId: string,
  stats: Stats,
  contentType: string = DEFAULT_CONTENT_TYPE,
): StoredArtifact {
  const key = buildArtifactKey(tenantId, artifactId);
  return {
    id: artifactId,
    key,
    objectKey: key,
    tenantId,
    size: stats.size,
    contentType,
    createdAt: stats.mtime.toISOString(),
  };
}

type OpenOutcome =
  | { ok: true; filePath: string; tenantId: string; artifactId: string }
  | { ok: false };

export class ArtifactStore {
  readonly root: string;
  readonly retentionDays: number;

  constructor(input?: ArtifactStoreInput) {
    const config = resolveStoreConfig(input);
    this.root = config.root;
    this.retentionDays = config.retentionDays;
  }

  get dir(): string {
    return this.root;
  }

  get artifactsDir(): string {
    return this.root;
  }

  private resolveTarget(tenantIdOrKey: unknown, id?: unknown): OpenOutcome {
    let tenantId: string;
    let artifactId: string;
    if (id !== undefined) {
      if (!isSafeArtifactSegment(tenantIdOrKey) || !isSafeArtifactSegment(id)) {
        return { ok: false };
      }
      tenantId = tenantIdOrKey;
      artifactId = id;
    } else {
      const parsed = parseArtifactKey(tenantIdOrKey);
      if (parsed === null) return { ok: false };
      tenantId = parsed.tenantId;
      artifactId = parsed.artifactId;
    }
    const filePath = resolveContainedArtifactFile(this.root, tenantId, artifactId);
    if (filePath === null) return { ok: false };
    return { ok: true, filePath, tenantId, artifactId };
  }

  /** Writes an artifact, applying optional mtime for deterministic retention tests. */
  store(
    inputOrTenant: StoreArtifactObjectInput | string,
    data?: unknown,
    options?: StoreArtifactOptions | string,
  ): StoredArtifact {
    let tenantRaw: unknown;
    let payload: unknown;
    let opts: StoreArtifactOptions = {};

    if (arguments.length >= 2 && typeof inputOrTenant === "string") {
      tenantRaw = inputOrTenant;
      payload = data;
      if (typeof options === "string") opts = { id: options };
      else if (isRecord(options)) opts = options as StoreArtifactOptions;
    } else if (isRecord(inputOrTenant)) {
      const objectInput = inputOrTenant as StoreArtifactObjectInput;
      tenantRaw = objectInput.tenantId ?? objectInput.tenant_id;
      payload =
        objectInput.data ??
        objectInput.body ??
        objectInput.content ??
        objectInput.bytes ??
        objectInput.payload;
      opts = objectInput;
    } else {
      throw new Error("invalid artifact store input");
    }

    const tenantId = assertSafeArtifactSegment(tenantRaw, "tenant id");
    const customId =
      opts.id ?? opts.artifactId ?? opts.artifact_id ?? generateArtifactId();
    const artifactId = assertSafeArtifactSegment(customId, "artifact id");
    const bytes = toBuffer(payload);
    const createdAt = toDate(opts.createdAt ?? opts.created_at);
    const contentType = normalizeContentType(opts.contentType ?? opts.content_type);

    const filePath = artifactFilePath(this.root, tenantId, artifactId);
    if (filePath === null) {
      throw new Error("artifact path escapes root");
    }
    mkdirSync(this.root, { recursive: true });
    mkdirSync(dirname(filePath), { recursive: true });
    if (resolveContainedArtifactDirectory(this.root, tenantId) === null) {
      throw new Error("artifact path escapes root");
    }
    try {
      const existing = lstatSync(filePath);
      if (existing.isSymbolicLink() || !existing.isFile()) {
        throw new Error("artifact path escapes root");
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    writeFileSync(filePath, bytes);
    if (createdAt !== undefined) {
      utimesSync(filePath, createdAt, createdAt);
    }
    writeContentType(this.root, tenantId, artifactId, contentType);
    const stats = lstatSync(filePath);
    return metadataFromStat(tenantId, artifactId, stats, contentType);
  }

  /** Opens a readable stream for one tenant artifact, or null when absent. */
  open(tenantIdOrKey: string, id?: string): OpenArtifact | null {
    const target = this.resolveTarget(tenantIdOrKey, id);
    if (!target.ok) return null;
    let stats: Stats;
    try {
      stats = lstatSync(target.filePath);
    } catch {
      return null;
    }
    if (!stats.isFile() || stats.isSymbolicLink()) return null;
    const contentType = readContentType(this.root, target.tenantId, target.artifactId);
    const metadata = metadataFromStat(
      target.tenantId,
      target.artifactId,
      stats,
      contentType,
    );
    return { ...metadata, stream: createReadStream(target.filePath) };
  }

  /** Reads raw artifact bytes, or null when absent/invalid. */
  read(tenantIdOrKey: string, id?: string): Buffer | null {
    const target = this.resolveTarget(tenantIdOrKey, id);
    if (!target.ok) return null;
    try {
      const stats = lstatSync(target.filePath);
      if (!stats.isFile() || stats.isSymbolicLink()) return null;
      return readFileSync(target.filePath);
    } catch {
      return null;
    }
  }

  /** Returns metadata plus parsed bytes, or null when absent/invalid. */
  get(tenantIdOrKey: string, id?: string): ArtifactWithData | null {
    const target = this.resolveTarget(tenantIdOrKey, id);
    if (!target.ok) return null;
    try {
      const stats = lstatSync(target.filePath);
      if (!stats.isFile() || stats.isSymbolicLink()) return null;
      const data = readFileSync(target.filePath);
      const contentType = readContentType(this.root, target.tenantId, target.artifactId);
      return {
        ...metadataFromStat(target.tenantId, target.artifactId, stats, contentType),
        data,
      };
    } catch {
      return null;
    }
  }

  /** Returns opaque metadata for one artifact, or null when absent/invalid. */
  stat(tenantIdOrKey: string, id?: string): StoredArtifact | null {
    const target = this.resolveTarget(tenantIdOrKey, id);
    if (!target.ok) return null;
    try {
      const stats = lstatSync(target.filePath);
      if (!stats.isFile() || stats.isSymbolicLink()) return null;
      const contentType = readContentType(this.root, target.tenantId, target.artifactId);
      return metadataFromStat(target.tenantId, target.artifactId, stats, contentType);
    } catch {
      return null;
    }
  }

  /** True when the tenant's artifact file exists as a regular file. */
  exists(tenantIdOrKey: string, id?: string): boolean {
    return this.stat(tenantIdOrKey, id) !== null;
  }

  /** Lists regular artifact files, optionally for one tenant. */
  list(tenantId?: string): StoredArtifact[] {
    const results: StoredArtifact[] = [];
    const tenantsRoot = join(this.root, ARTIFACT_KEY_PREFIX);
    if (!existsSync(tenantsRoot)) return results;
    try {
      const rootStats = lstatSync(tenantsRoot);
      if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) return results;
    } catch {
      return results;
    }

    const tenantDirs =
      tenantId === undefined
        ? this.tenantDirectoryNames(tenantsRoot)
        : isSafeArtifactSegment(tenantId)
          ? [tenantId]
          : [];
    for (const tenant of tenantDirs) {
      const dir = join(tenantsRoot, tenant);
      let entries: string[];
      try {
        const dirStats = lstatSync(dir);
        if (dirStats.isSymbolicLink() || !dirStats.isDirectory()) continue;
        entries = readdirSync(dir);
      } catch {
        continue;
      }
      for (const name of entries) {
        if (!isSafeArtifactSegment(name)) continue;
        const filePath = join(dir, name);
        try {
          const stats = lstatSync(filePath);
          if (!stats.isFile() || stats.isSymbolicLink()) continue;
          results.push(
            metadataFromStat(
              tenant,
              name,
              stats,
              readContentType(this.root, tenant, name),
            ),
          );
        } catch {
          continue;
        }
      }
    }
    results.sort((left, right) => left.key.localeCompare(right.key));
    return results;
  }

  private tenantDirectoryNames(tenantsRoot: string): string[] {
    try {
      return readdirSync(tenantsRoot).filter((name) => {
        if (!isSafeArtifactSegment(name)) return false;
        try {
          const stats = lstatSync(join(tenantsRoot, name));
          return stats.isDirectory() && !stats.isSymbolicLink();
        } catch {
          return false;
        }
      });
    } catch {
      return [];
    }
  }

  /** Deletes one artifact file; true when a file was removed. */
  delete(tenantIdOrKey: string, id?: string): boolean {
    const target = this.resolveTarget(tenantIdOrKey, id);
    if (!target.ok) return false;
    try {
      const stats = lstatSync(target.filePath);
      if (!stats.isFile() || stats.isSymbolicLink()) return false;
      unlinkSync(target.filePath);
      deleteContentType(this.root, target.tenantId, target.artifactId);
      return true;
    } catch {
      return false;
    }
  }
}
