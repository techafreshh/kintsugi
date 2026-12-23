-- Instance legacy scope cleanup (issue #448): onboarding probes before #420
-- persisted the fabricated placeholder `["workflows:read"]` when n8n exposed
-- no real scopes. Clear those exact rows to the unrecorded-scopes default
-- without touching lifecycle timestamps or legitimate scope sets.

UPDATE instances
SET scopes = '[]'::jsonb
WHERE scopes = '["workflows:read"]'::jsonb;
