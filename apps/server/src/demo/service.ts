/**
 * Public read-only demo service (issue #109): resolves the demo tenant by its
 * slug through the unscoped registry lookup, then delegates list/detail reads
 * to the existing failure domain service. Missing tenant, empty failure list,
 * or unknown detail ids all map to `not_found`.
 */
import { DEMO_TENANT_ID, DEMO_TENANT_SLUG } from "./ids.js";
import type {
  DemoDetailOutcome,
  DemoOverviewOutcome,
  DemoService,
  DemoServiceOptions,
} from "./types.js";

export function createDemoService(options: DemoServiceOptions): DemoService {
  const { findTenantBySlug, failures } = options;

  return {
    async overview(): Promise<DemoOverviewOutcome> {
      const tenant = await findTenantBySlug(DEMO_TENANT_SLUG);
      if (tenant === null || tenant.id !== DEMO_TENANT_ID) {
        return { ok: false, error: "not_found" };
      }
      const outcome = await failures.list(tenant.id, {});
      if (!outcome.ok || outcome.failures.length === 0) {
        return { ok: false, error: "not_found" };
      }
      return {
        ok: true,
        tenant: { slug: tenant.slug, name: tenant.name },
        failures: outcome.failures,
      };
    },

    async detail(failureId: string): Promise<DemoDetailOutcome> {
      const tenant = await findTenantBySlug(DEMO_TENANT_SLUG);
      if (tenant === null || tenant.id !== DEMO_TENANT_ID) {
        return { ok: false, error: "not_found" };
      }
      const outcome = await failures.detail(tenant.id, failureId);
      if (!outcome.ok) return { ok: false, error: "not_found" };
      return { ok: true, failure: outcome.failure };
    },
  };
}
