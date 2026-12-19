-- Deterministic diagnosis rules (issue #94): each diagnosis persists the
-- matched rule ids, a root-cause string, and structured evidence pointers.

ALTER TABLE diagnoses ADD COLUMN IF NOT EXISTS rule_hits jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE diagnoses ADD COLUMN IF NOT EXISTS root_cause text;
ALTER TABLE diagnoses ADD COLUMN IF NOT EXISTS evidence jsonb NOT NULL DEFAULT '[]'::jsonb;
