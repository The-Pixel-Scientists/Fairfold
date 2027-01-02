-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0746, down: a visit holds 50 follow-up actions again. Refused
-- while one holds more, for they would be lost.

-- The check sees every row, which a query under forced row security does not.
DO $refuse$
BEGIN
  ALTER TABLE assure.monitoring_visit
    DROP CONSTRAINT monitoring_visit_follow_ups_check,
    ADD CONSTRAINT monitoring_visit_follow_ups_check CHECK (
      jsonb_typeof(follow_ups) = 'array' AND jsonb_array_length(follow_ups) <= 50
      AND octet_length(follow_ups::text) <= 40000
      AND NOT jsonb_path_exists(follow_ups, '$[*] ? (@.type() != "object"
        || !exists(@.action ? (@.type() == "string"))
        || !exists(@.done ? (@.type() == "boolean")))'));
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0746 cannot be rolled back while a visit holds more than 50 follow-up actions: they would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;
