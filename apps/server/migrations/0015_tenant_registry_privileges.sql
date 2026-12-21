-- Tenant registry privilege narrowing (issue #154). `tenants` is the
-- intentionally unscoped registry with no RLS, so the application role must
-- not query or mutate it directly. Revoke all table privileges from
-- `kintsugi_app` and expose only the two tenant-discovery read shapes through
-- narrow SECURITY DEFINER functions owned by the migration/admin role.

REVOKE ALL PRIVILEGES ON TABLE tenants FROM kintsugi_app;

CREATE OR REPLACE FUNCTION kintsugi_list_tenants()
RETURNS TABLE (id uuid, name text, slug text, created_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT t.id, t.name, t.slug, t.created_at
  FROM public.tenants AS t
  ORDER BY t.created_at, t.id;
$$;

CREATE OR REPLACE FUNCTION kintsugi_find_tenant_by_slug(requested_slug text)
RETURNS TABLE (id uuid, name text, slug text, created_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT t.id, t.name, t.slug, t.created_at
  FROM public.tenants AS t
  WHERE t.slug = requested_slug
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION kintsugi_list_tenants() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION kintsugi_list_tenants() TO kintsugi_app;

REVOKE ALL ON FUNCTION kintsugi_find_tenant_by_slug(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION kintsugi_find_tenant_by_slug(text) TO kintsugi_app;
