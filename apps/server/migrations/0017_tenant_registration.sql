-- Self-serve tenant registration (issue #341). `tenants` stays without direct
-- table privileges for `kintsugi_app` (0015); account bootstrap creates a
-- tenant through this narrow SECURITY DEFINER function that returns zero rows
-- on a duplicate slug instead of raising a unique violation.

CREATE OR REPLACE FUNCTION kintsugi_create_tenant(requested_name text, requested_slug text)
RETURNS TABLE (id uuid, name text, slug text, created_at timestamptz)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  INSERT INTO public.tenants (name, slug)
  VALUES (requested_name, requested_slug)
  ON CONFLICT (slug) DO NOTHING
  RETURNING tenants.id, tenants.name, tenants.slug, tenants.created_at;
$$;

REVOKE ALL ON FUNCTION kintsugi_create_tenant(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION kintsugi_create_tenant(text, text) TO kintsugi_app;

-- One case-insensitive account email per tenant, enforced at the database
-- boundary so concurrent owner user creation cannot insert duplicates.
CREATE UNIQUE INDEX IF NOT EXISTS users_tenant_email_uidx
  ON users (tenant_id, lower(email))
  WHERE email IS NOT NULL;
