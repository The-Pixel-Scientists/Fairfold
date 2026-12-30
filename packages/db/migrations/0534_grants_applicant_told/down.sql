-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0534, down: nothing says that the applicant was told. Refused
-- while any reference says so, which would otherwise be lost.

-- The check sees every row, which a query under forced row security does not.
DO $refuse$
BEGIN
  ALTER TABLE grants.reference ADD CONSTRAINT rollback_empty CHECK (NOT applicant_told);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0534 cannot be rolled back while a reference says that the applicant was told: it would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

ALTER TABLE grants.reference DROP COLUMN applicant_told;
