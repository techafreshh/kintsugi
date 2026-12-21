/**
 * Self-serve account registration domain (issue #341): tenant + owner
 * bootstrap, owner-managed user creation, slug/email normalization, password
 * hashing, and session issuance. Framework- and pg-free: persistence goes
 * through the injected `RegistrationRepository`.
 */
import { randomBytes } from "node:crypto";
import { DEMO_TENANT_SLUG } from "../demo/ids.js";
import { hashPassword as defaultHashPassword } from "./password.js";
import { isRole, type Role } from "./roles.js";
import {
  generateSessionToken,
  hashSessionToken,
  SESSION_TTL_SECONDS,
} from "./session.js";
import type { NewSessionRecord } from "./service.js";

const MAX_EMAIL_LENGTH = 320;
const MAX_SLUG_LENGTH = 64;
const AUTO_SLUG_ATTEMPTS = 5;
// The public demo tenant is resolved by slug; self-serve registration must not
// claim that slug (or any future reserved demo slug).
const RESERVED_TENANT_SLUGS: ReadonlySet<string> = new Set([DEMO_TENANT_SLUG]);

export interface RegisterInput {
  email: string;
  password: string;
  name?: string | null;
  tenantName?: string | null;
  tenantSlug?: string | null;
}

export interface TenantSummary {
  id: string;
  name: string;
  slug: string;
}

export interface UserSummary {
  id: string;
  tenantId: string;
  email: string;
  name: string | null;
  role: string;
}

export interface RegisterResult {
  token: string;
  expiresAt: Date;
  ttlSeconds: number;
  tenant: TenantSummary;
  user: {
    id: string;
    email: string;
    name: string;
    role: Role;
  };
}

export type RegisterOutcome =
  | { status: "created"; result: RegisterResult }
  | { status: "invalid_input" }
  | { status: "slug_taken" };

export interface CreateUserInput {
  tenantId: string;
  email: string;
  password: string;
  name?: string | null;
  role?: string | null;
}

export interface CreatedUser {
  id: string;
  tenantId: string;
  email: string;
  name: string;
  role: Role;
}

export type CreateUserOutcome =
  | { status: "created"; user: CreatedUser }
  | { status: "invalid_input" }
  | { status: "duplicate_email" };

export interface NewTenantOwner {
  tenantName: string;
  tenantSlug: string;
  email: string;
  name: string;
  passwordHash: string;
}

export interface NewTenantUser {
  tenantId: string;
  email: string;
  name: string;
  role: Role;
  passwordHash: string;
}

export type CreateTenantOwnerOutcome =
  | {
      status: "created";
      tenant: TenantSummary;
      user: UserSummary;
    }
  | { status: "slug_taken" };

export type CreateUserRecordOutcome =
  | { status: "created"; user: UserSummary }
  | { status: "duplicate_email" };

export interface RegistrationRepository {
  createTenantWithOwner(input: NewTenantOwner): Promise<CreateTenantOwnerOutcome>;
  createUser(input: NewTenantUser): Promise<CreateUserRecordOutcome>;
  createSession(input: NewSessionRecord): Promise<void>;
}

export interface RegistrationService {
  register(input: RegisterInput): Promise<RegisterOutcome>;
  createUser(input: CreateUserInput): Promise<CreateUserOutcome>;
}

export interface RegistrationServiceOptions {
  repository: RegistrationRepository;
  hashPassword?: (password: string) => Promise<string>;
  now?: () => Date;
  ttlSeconds?: number;
}

/** Trims and lowercases an email; rejects blank or overlong values. */
export function normalizeEmail(value: string): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email === "" || email.length > MAX_EMAIL_LENGTH) return null;
  return email;
}

/** Normalizes a tenant slug to lowercase `[a-z0-9-]`, capped at 64 chars. */
export function slugify(value: string): string {
  if (typeof value !== "string") return "";
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/g, "");
}

/** Default workspace name for a signup: `<email-local-part> workspace`. */
export function deriveTenantName(email: string): string {
  const local = email.split("@")[0]?.trim() ?? "";
  return `${local === "" ? "workspace" : local} workspace`;
}

function deriveAutoSlug(tenantName: string, email: string): string {
  const fromName = slugify(tenantName);
  if (fromName !== "") return fromName;
  const local = email.split("@")[0] ?? "";
  const fromEmail = slugify(local);
  return fromEmail === "" ? "workspace" : fromEmail;
}

function slugWithSuffix(base: string, suffix: string): string {
  const maxBase = Math.max(1, MAX_SLUG_LENGTH - suffix.length - 1);
  const root = base.slice(0, maxBase).replace(/-+$/g, "") || "tenant";
  return `${root}-${suffix}`;
}

function randomSuffix(): string {
  return randomBytes(3).toString("hex");
}

type OptionalText = { ok: true; value: string | null } | { ok: false };

function optionalText(value: unknown): OptionalText {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false };
  const trimmed = value.trim();
  return { ok: true, value: trimmed === "" ? null : trimmed };
}

function resolveTtl(ttlSeconds: number | undefined): number {
  if (
    ttlSeconds !== undefined &&
    Number.isFinite(ttlSeconds) &&
    ttlSeconds > 0
  ) {
    return Math.floor(ttlSeconds);
  }
  return SESSION_TTL_SECONDS;
}

function resolveRole(value: string | null): Role | null {
  if (value === null) return "member";
  const normalized = value.trim().toLowerCase();
  return isRole(normalized) ? normalized : null;
}

export function createRegistrationService(
  options: RegistrationServiceOptions,
): RegistrationService {
  const { repository } = options;
  const hashPassword = options.hashPassword ?? defaultHashPassword;
  const now = options.now ?? (() => new Date());
  const ttlSeconds = resolveTtl(options.ttlSeconds);

  async function register(input: RegisterInput): Promise<RegisterOutcome> {
    if (typeof input.email !== "string" || typeof input.password !== "string") {
      return { status: "invalid_input" };
    }
    const email = normalizeEmail(input.email);
    if (email === null || input.password === "") {
      return { status: "invalid_input" };
    }
    const rawName = optionalText(input.name);
    const rawTenantName = optionalText(input.tenantName);
    const rawSlug = optionalText(input.tenantSlug);
    if (!rawName.ok || !rawTenantName.ok || !rawSlug.ok) {
      return { status: "invalid_input" };
    }

    const tenantName = rawTenantName.value ?? deriveTenantName(email);
    const userName = rawName.value ?? email;
    let explicitSlug: string | null = null;
    if (rawSlug.value !== null) {
      explicitSlug = slugify(rawSlug.value);
      if (explicitSlug === "") return { status: "invalid_input" };
    }
    const baseSlug = explicitSlug ?? deriveAutoSlug(tenantName, email);
    const passwordHash = await hashPassword(input.password);
    const attempts = explicitSlug === null ? AUTO_SLUG_ATTEMPTS : 1;

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const tenantSlug =
        attempt === 0
          ? baseSlug
          : slugWithSuffix(baseSlug, randomSuffix());
      if (RESERVED_TENANT_SLUGS.has(tenantSlug)) continue;
      const created = await repository.createTenantWithOwner({
        tenantName,
        tenantSlug,
        email,
        name: userName,
        passwordHash,
      });
      if (created.status === "slug_taken") continue;

      const token = generateSessionToken();
      const tokenHash = hashSessionToken(token);
      const expiresAt = new Date(now().getTime() + ttlSeconds * 1000);
      await repository.createSession({
        tenantId: created.tenant.id,
        userId: created.user.id,
        tokenHash,
        expiresAt,
      });
      return {
        status: "created",
        result: {
          token,
          expiresAt,
          ttlSeconds,
          tenant: created.tenant,
          user: {
            id: created.user.id,
            email: created.user.email,
            name: created.user.name ?? userName,
            role: isRole(created.user.role) ? created.user.role : "owner",
          },
        },
      };
    }
    return { status: "slug_taken" };
  }

  async function createUser(input: CreateUserInput): Promise<CreateUserOutcome> {
    if (
      typeof input.tenantId !== "string" ||
      input.tenantId.trim() === "" ||
      typeof input.email !== "string" ||
      typeof input.password !== "string"
    ) {
      return { status: "invalid_input" };
    }
    const email = normalizeEmail(input.email);
    if (email === null || input.password === "") {
      return { status: "invalid_input" };
    }
    const rawName = optionalText(input.name);
    const rawRole = optionalText(input.role);
    if (!rawName.ok || !rawRole.ok) return { status: "invalid_input" };
    const role = resolveRole(rawRole.value);
    if (role === null) return { status: "invalid_input" };

    const name = rawName.value ?? email;
    const passwordHash = await hashPassword(input.password);
    const created = await repository.createUser({
      tenantId: input.tenantId.trim(),
      email,
      name,
      role,
      passwordHash,
    });
    if (created.status === "duplicate_email") {
      return { status: "duplicate_email" };
    }
    return {
      status: "created",
      user: {
        id: created.user.id,
        tenantId: created.user.tenantId,
        email: created.user.email,
        name: created.user.name ?? name,
        role: isRole(created.user.role) ? created.user.role : role,
      },
    };
  }

  return { register, createUser };
}
