-- Patch planning stage (issue #96): persist per-patch risk labels and explicit
-- no-patch refusal reasons on failures. Both columns are nullable so existing
-- patch/failure rows stay valid.

ALTER TABLE patches ADD COLUMN IF NOT EXISTS risk_level text;
ALTER TABLE failures ADD COLUMN IF NOT EXISTS patch_refusal_reason text;
