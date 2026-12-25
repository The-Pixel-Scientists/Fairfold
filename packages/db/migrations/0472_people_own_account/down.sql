-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0472, down: clearing a candidate leaves their own account on
-- what they did again. It stops once anybody who applied on the portal has
-- been cleared, as every row must say who made it and nobody can say who.

ALTER TABLE people.candidate
  DROP CONSTRAINT candidate_made_by,
  ALTER COLUMN created_by SET NOT NULL,
  ALTER COLUMN updated_by SET NOT NULL;
ALTER TABLE people.stage_move ALTER COLUMN created_by SET NOT NULL;
ALTER TABLE people.slot ALTER COLUMN updated_by SET NOT NULL;
ALTER TABLE people.offer ALTER COLUMN updated_by SET NOT NULL;

CREATE OR REPLACE TRIGGER keep_cleared BEFORE UPDATE ON people.candidate
  FOR EACH ROW EXECUTE FUNCTION people.keep_cleared(
    '{"person_id": null, "response_id": null, "message": "", "note": ""}', 'id',
    'cleared_at', 'ended_at');
CREATE OR REPLACE TRIGGER keep_cleared BEFORE INSERT OR UPDATE ON people.stage_move
  FOR EACH ROW EXECUTE FUNCTION people.keep_cleared('{"note": ""}', 'candidate_id');
CREATE OR REPLACE TRIGGER keep_cleared BEFORE INSERT OR UPDATE ON people.slot
  FOR EACH ROW EXECUTE FUNCTION people.keep_cleared('{"candidate_id": null, "booked_at": null}', 'candidate_id');
CREATE OR REPLACE TRIGGER keep_cleared BEFORE INSERT OR UPDATE ON people.offer
  FOR EACH ROW EXECUTE FUNCTION people.keep_cleared(
    '{"terms": "", "answer_note": "", "status": "withdrawn"}', 'candidate_id');

GRANT CREATE ON SCHEMA people TO owner_people_clear_candidate;
SET LOCAL ROLE owner_people_clear_candidate;

CREATE OR REPLACE FUNCTION people.clear_candidate(candidate_id uuid)
  RETURNS boolean
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  clear_tenant CONSTANT uuid := app.current_tenant_id();
  held people.candidate;
  months integer;
BEGIN
  IF clear_tenant IS NULL THEN
    RAISE EXCEPTION 'Clearing a candidate needs a tenant.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  SELECT c.* INTO held FROM people.candidate AS c
   WHERE c.tenant_id = clear_tenant AND c.id = clear_candidate.candidate_id
     FOR UPDATE;
  IF NOT FOUND OR held.cleared_at IS NOT NULL THEN
    RETURN false;
  END IF;
  SELECT CASE WHEN g.kind = 'hired' THEN COALESCE(s.keep_hired_months, 12)
              ELSE COALESCE(s.keep_months, 6) END
    INTO months
    FROM people.stage AS g
    LEFT JOIN people.setting AS s ON s.tenant_id = g.tenant_id
   WHERE g.tenant_id = clear_tenant AND g.id = held.stage_id;
  IF NOT party.is_erased(clear_tenant, held.person_id)
     AND (held.ended_at IS NULL
          OR held.ended_at > pg_catalog.now() - pg_catalog.make_interval(months => months)) THEN
    RAISE EXCEPTION 'A candidate is cleared once their time is up, or once they are erased.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;

  DELETE FROM people.monitoring_response AS r
   WHERE r.tenant_id = clear_tenant AND r.candidate_id = held.id;
  DELETE FROM people.document AS d
   WHERE d.tenant_id = clear_tenant AND d.candidate_id = held.id;
  DELETE FROM people.offer_check AS k
   WHERE k.tenant_id = clear_tenant AND k.candidate_id = held.id;
  -- What was still to happen does not: the time is free for someone else, and
  -- an offer nobody answered is withdrawn.
  UPDATE people.slot AS t SET candidate_id = NULL, booked_at = NULL
   WHERE t.tenant_id = clear_tenant AND t.candidate_id = held.id
     AND t.starts_at > pg_catalog.now();
  UPDATE people.offer AS o
     SET terms = '', answer_note = '',
         status = CASE WHEN o.status = 'made' THEN 'withdrawn' ELSE o.status END
   WHERE o.tenant_id = clear_tenant AND o.candidate_id = held.id;
  UPDATE people.score AS p SET note = ''
    FROM people.sheet AS h
   WHERE h.tenant_id = clear_tenant AND h.candidate_id = held.id
     AND p.tenant_id = h.tenant_id AND p.sheet_id = h.id AND p.note <> '';
  UPDATE people.sheet AS h SET comment = ''
   WHERE h.tenant_id = clear_tenant AND h.candidate_id = held.id AND h.comment <> '';
  UPDATE people.stage_move AS m SET note = ''
   WHERE m.tenant_id = clear_tenant AND m.candidate_id = held.id AND m.note <> '';
  UPDATE forms.response AS a SET answers = '{}'
   WHERE a.tenant_id = clear_tenant AND a.id = held.response_id AND a.answers <> '{}';
  UPDATE people.candidate AS c
     SET person_id = NULL, response_id = NULL, message = '', note = '',
         ended_at = COALESCE(c.ended_at, pg_catalog.now()), cleared_at = pg_catalog.now()
   WHERE c.tenant_id = clear_tenant AND c.id = held.id;
  RETURN true;
END
$function$;

RESET ROLE;
REVOKE CREATE ON SCHEMA people FROM owner_people_clear_candidate;

REVOKE SELECT (updated_by), UPDATE (updated_by) ON people.offer FROM owner_people_clear_candidate;
REVOKE SELECT (vacancy_id, updated_by), UPDATE (updated_by)
    ON people.slot FROM owner_people_clear_candidate;
REVOKE SELECT (created_by), UPDATE (created_by) ON people.stage_move FROM owner_people_clear_candidate;
REVOKE UPDATE (created_by, updated_by) ON people.candidate FROM owner_people_clear_candidate;
REVOKE SELECT (tenant_id, id, user_id) ON party.person FROM owner_people_clear_candidate;
REVOKE SELECT (tenant_id, id, user_id) ON app.membership FROM owner_people_clear_candidate;
