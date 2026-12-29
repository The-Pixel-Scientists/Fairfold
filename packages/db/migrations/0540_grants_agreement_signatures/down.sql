-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0540, down: one person accepts an agreement, as migration 0215
-- left it. Refused while an agreement needs more than one signature, since
-- who gave them would be lost and one still waiting would need only one.

-- The check sees every row, which a query under forced row security does not.
DO $refuse$
BEGIN
  ALTER TABLE grants.agreement ADD CONSTRAINT rollback_one CHECK (signatures_needed = 1);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0540 cannot be rolled back while an agreement needs more than one signature: the signatures would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

CREATE OR REPLACE FUNCTION grants.check_agreement_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF (NEW.tenant_id, NEW.id, NEW.application_id, NEW.created_at, NEW.created_by)
       IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.application_id, OLD.created_at, OLD.created_by) THEN
    RAISE EXCEPTION 'An agreement keeps its application and who wrote it.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'agreement_fixed';
  END IF;
  IF OLD.state = 'accepted' THEN
    RAISE EXCEPTION 'An accepted agreement does not change.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'agreement_accepted_fixed';
  END IF;
  IF OLD.state = 'offered' AND NEW.terms IS DISTINCT FROM OLD.terms THEN
    RAISE EXCEPTION 'An offered agreement keeps its terms. Take the offer back first.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'agreement_offered_fixed';
  END IF;
  IF NEW.state = 'accepted' THEN
    IF OLD.state <> 'offered' THEN
      RAISE EXCEPTION 'Only an offered agreement is accepted.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'agreement_offered_first';
    END IF;
    NEW.accepted_at := pg_catalog.now();
  END IF;
  IF NEW.state = 'offered' AND OLD.state = 'draft' THEN
    NEW.offered_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;

DROP TABLE grants.agreement_signature;
DROP FUNCTION grants.check_agreement_signature();
DROP FUNCTION grants.agreement_digest(uuid);
DROP FUNCTION grants.agreement_says(uuid);
DROP TABLE grants.agreement_setting;
ALTER TABLE grants.agreement
  DROP CONSTRAINT rollback_one,
  DROP COLUMN signatures_needed,
  DROP COLUMN offer,
  DROP COLUMN agreed;
