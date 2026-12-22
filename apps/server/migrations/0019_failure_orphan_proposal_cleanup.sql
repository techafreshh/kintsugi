-- Failure recurrence orphan cleanup (issue #430): deleting a prior failure
-- must clear the recurrence link together with its advisory rollback proposal
-- and timestamp. PostgreSQL restricts ON DELETE SET NULL columns to foreign
-- key columns, so a BEFORE DELETE trigger performs the coupled cleanup while
-- the 0018 self-FK keeps referential integrity. Repair rows orphaned by the
-- previous single-column SET NULL action first.

UPDATE failures
SET rollback_proposal = NULL,
    rollback_proposed_at = NULL
WHERE prior_failure_id IS NULL
  AND (rollback_proposal IS NOT NULL OR rollback_proposed_at IS NOT NULL);

CREATE OR REPLACE FUNCTION clear_orphaned_failure_rollback_proposal()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE failures
  SET prior_failure_id = NULL,
      rollback_proposal = NULL,
      rollback_proposed_at = NULL
  WHERE tenant_id = OLD.tenant_id
    AND prior_failure_id = OLD.id;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS failures_clear_orphan_proposal ON failures;
CREATE TRIGGER failures_clear_orphan_proposal
BEFORE DELETE ON failures
FOR EACH ROW
EXECUTE FUNCTION clear_orphaned_failure_rollback_proposal();
