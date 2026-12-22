/**
 * Registration persistence (issue #341, atomic provisioning in #360): one
 * admin-free transaction creates a tenant through the
 * `kintsugi_create_tenant` SECURITY DEFINER function and inserts its owner and
 * initial session under the new tenant's RLS context, appending the
 * `workspace_registered` audit event before commit; member creation runs
 * through `tenantScope` and appends one secret-free `user_created` audit
 * event in the same transaction with the authenticated owner as actor.
 */
import type {
  CreateTenantOwnerOutcome,
  CreateUserRecordOutcome,
  NewTenantOwner,
  NewTenantUser,
  RegistrationRepository,
  TenantSummary,
  UserSummary,
} from "../auth/registration.js";
import { appendAuditEvent } from "./audit-repository.js";
import { insertSession } from "./session-writer.js";
import {
  APP_ROLE,
  TENANT_SETTING,
  type TenantPool,
  type TenantQueryResult,
} from "./tenant-context.js";
import {
  tenantScope,
  type QueryablePool,
} from "./tenant.js";

export interface RegistrationDbPool extends QueryablePool, TenantPool {
  query(text: string, params?: unknown[]): Promise<TenantQueryResult>;
}

function mapUser(
  row: Record<string, unknown>,
  fallbackTenantId: string,
): UserSummary {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id ?? fallbackTenantId),
    email: String(row.email ?? ""),
    name: row.name === null || row.name === undefined ? null : String(row.name),
    role: String(row.role ?? "member"),
  };
}

function mapTenant(row: Record<string, unknown>): TenantSummary {
  return {
    id: String(row.id),
    name: String(row.name ?? ""),
    slug: String(row.slug ?? ""),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "23505"
  );
}

function normalizeActor(actor: string | null | undefined): string {
  const trimmed = typeof actor === "string" ? actor.trim() : "";
  return trimmed === "" ? "api" : trimmed;
}

async function createTenantWithOwner(
  pool: RegistrationDbPool,
  input: NewTenantOwner,
): Promise<CreateTenantOwnerOutcome> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    try {
      await client.query(`SET LOCAL ROLE ${APP_ROLE}`);
      const tenantResult = await client.query(
        "SELECT id, name, slug, created_at FROM public.kintsugi_create_tenant($1, $2)",
        [input.tenantName, input.tenantSlug],
      );
      const tenantRow = tenantResult.rows[0];
      if (tenantRow === undefined) {
        await client.query("COMMIT");
        return { status: "slug_taken" };
      }
      const tenant = mapTenant(tenantRow);
      await client.query(
        `SELECT set_config('${TENANT_SETTING}', $1, true)`,
        [tenant.id],
      );
      const userResult = await client.query(
        `INSERT INTO users (tenant_id, email, name, role, password_hash)
         VALUES ($1, $2, $3, 'owner', $4)
         RETURNING id, tenant_id, email, name, role`,
        [tenant.id, input.email, input.name, input.passwordHash],
      );
      const userRow = userResult.rows[0];
      if (userRow === undefined) {
        throw new Error("createTenantWithOwner returned no user");
      }
      const user = mapUser(userRow, tenant.id);
      await insertSession(client, {
        tenantId: tenant.id,
        userId: user.id,
        tokenHash: input.session.tokenHash,
        expiresAt: input.session.expiresAt,
      });
      await appendAuditEvent(client, {
        tenantId: tenant.id,
        actor: user.email,
        action: "workspace_registered",
        target: tenant.id,
        payload: {
          tenant_id: tenant.id,
          tenant_slug: tenant.slug,
          user_id: user.id,
          role: user.role,
        },
      });
      await client.query("COMMIT");
      return {
        status: "created",
        tenant,
        user,
      };
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // The original failure is the one worth surfacing.
      }
      throw error;
    }
  } finally {
    client.release();
  }
}

async function createUser(
  pool: RegistrationDbPool,
  input: NewTenantUser,
): Promise<CreateUserRecordOutcome> {
  const auditActor = normalizeActor(input.actor);
  try {
    return await tenantScope(pool, input.tenantId).run(async (client) => {
      const existing = await client.query(
        `SELECT id
         FROM users
         WHERE lower(email) = $1
         LIMIT 1`,
        [input.email.trim().toLowerCase()],
      );
      if (existing.rows[0] !== undefined) {
        return { status: "duplicate_email" };
      }
      const inserted = await client.query(
        `INSERT INTO users (tenant_id, email, name, role, password_hash)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, tenant_id, email, name, role`,
        [
          input.tenantId,
          input.email,
          input.name,
          input.role,
          input.passwordHash,
        ],
      );
      const row = inserted.rows[0];
      if (row === undefined) {
        throw new Error("createUser returned no row");
      }
      const user = mapUser(row, input.tenantId);
      await appendAuditEvent(client, {
        tenantId: input.tenantId,
        actor: auditActor,
        action: "user_created",
        target: user.id,
        payload: {
          user_id: user.id,
          tenant_id: user.tenantId,
          email: user.email,
          name: user.name,
          role: user.role,
          action: "create",
          event: "user_created",
          stage: "user",
          actor: auditActor,
        },
      });
      return { status: "created", user };
    });
  } catch (error) {
    if (isUniqueViolation(error)) return { status: "duplicate_email" };
    throw error;
  }
}

export function createRegistrationRepository(
  pool: RegistrationDbPool,
): RegistrationRepository {
  return {
    createTenantWithOwner: (input) => createTenantWithOwner(pool, input),
    createUser: (input) => createUser(pool, input),
  };
}
