-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0472, up: clearing a candidate takes away their own account too
-- (ADR 0077). Someone who applies on the portal makes their own row, and is
-- the last to change it when they book a time, answer an offer or withdraw.
-- people.clear_candidate() took away the link to the person and left those
-- columns, which name the account they sign in with. It now empties each one
-- that is theirs, as Volunteers does since migration 0465. Staff's own names
-- stay on what staff did.

ALTER TABLE people.candidate
  ALTER COLUMN created_by DROP NOT NULL,
  ALTER COLUMN updated_by DROP NOT NULL,
  ADD CONSTRAINT candidate_made_by CHECK (
    cleared_at IS NOT NULL OR num_nulls(created_by, updated_by) = 0);
ALTER TABLE people.stage_move ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE people.slot ALTER COLUMN updated_by DROP NOT NULL;
ALTER TABLE people.offer ALTER COLUMN updated_by DROP NOT NULL;

-- As migration 0426 made them, with the account among what clearing empties.
CREATE OR REPLACE TRIGGER keep_cleared BEFORE UPDATE ON people.candidate
  FOR EACH ROW EXECUTE FUNCTION people.keep_cleared(
    '{"person_id": null, "response_id": null, "message": "", "note": "", "created_by": null, "updated_by": null}',
    'id', 'cleared_at', 'ended_at');
CREATE OR REPLACE TRIGGER keep_cleared BEFORE INSERT OR UPDATE ON people.stage_move
  FOR EACH ROW EXECUTE FUNCTION
    people.keep_cleared('{"note": "", "created_by": null}', 'candidate_id');
CREATE OR REPLACE TRIGGER keep_cleared BEFORE INSERT OR UPDATE ON people.slot
  FOR EACH ROW EXECUTE FUNCTION
    people.keep_cleared('{"candidate_id": null, "booked_at": null, "updated_by": null}', 'candidate_id');
CREATE OR REPLACE TRIGGER keep_cleared BEFORE INSERT OR UPDATE ON people.offer
  FOR EACH ROW EXECUTE FUNCTION people.keep_cleared(
    '{"terms": "", "answer_note": "", "status": "withdrawn", "updated_by": null}', 'candidate_id');

GRANT SELECT (tenant_id, id, user_id) ON app.membership TO owner_people_clear_candidate;
GRANT SELECT (tenant_id, id, user_id) ON party.person TO owner_people_clear_candidate;
GRANT UPDATE (created_by, updated_by) ON people.candidate TO owner_people_clear_candidate;
GRANT SELECT (created_by), UPDATE (created_by) ON people.stage_move TO owner_people_clear_candidate;
GRANT SELECT (vacancy_id, updated_by), UPDATE (updated_by)
   ON people.slot TO owner_people_clear_candidate;
GRANT SELECT (updated_by), UPDATE (updated_by) ON people.offer TO owner_people_clear_candidate;

-- Replaced as its owner, so it keeps its owner and grants (ADR 0023).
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
  own uuid[];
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

  -- Read before the link to the person goes. Whoever applied on the portal
  -- made their own row, so it says so even once their account has gone.
  own := ARRAY(
    SELECT m.id FROM party.person AS p
      JOIN app.membership AS m ON m.tenant_id = p.tenant_id AND m.user_id = p.user_id
     WHERE p.tenant_id = clear_tenant AND p.id = held.person_id);
  IF held.source = 'portal' THEN
    own := own || held.created_by;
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
  -- A time they gave back names nobody, but still says who gave it back.
  UPDATE people.slot AS t SET updated_by = NULL
   WHERE t.tenant_id = clear_tenant AND t.vacancy_id = held.vacancy_id
     AND t.updated_by = ANY (own);
  UPDATE people.offer AS o
     SET terms = '', answer_note = '',
         status = CASE WHEN o.status = 'made' THEN 'withdrawn' ELSE o.status END,
         updated_by = CASE WHEN o.updated_by <> ALL (own) THEN o.updated_by END
   WHERE o.tenant_id = clear_tenant AND o.candidate_id = held.id;
  UPDATE people.score AS p SET note = ''
    FROM people.sheet AS h
   WHERE h.tenant_id = clear_tenant AND h.candidate_id = held.id
     AND p.tenant_id = h.tenant_id AND p.sheet_id = h.id AND p.note <> '';
  UPDATE people.sheet AS h SET comment = ''
   WHERE h.tenant_id = clear_tenant AND h.candidate_id = held.id AND h.comment <> '';
  UPDATE people.stage_move AS m
     SET note = '', created_by = CASE WHEN m.created_by <> ALL (own) THEN m.created_by END
   WHERE m.tenant_id = clear_tenant AND m.candidate_id = held.id
     AND (m.note <> '' OR m.created_by = ANY (own));
  UPDATE forms.response AS a SET answers = '{}'
   WHERE a.tenant_id = clear_tenant AND a.id = held.response_id AND a.answers <> '{}';
  UPDATE people.candidate AS c
     SET person_id = NULL, response_id = NULL, message = '', note = '',
         ended_at = COALESCE(c.ended_at, pg_catalog.now()), cleared_at = pg_catalog.now(),
         created_by = CASE WHEN c.created_by <> ALL (own) THEN c.created_by END,
         updated_by = CASE WHEN c.updated_by <> ALL (own) THEN c.updated_by END
   WHERE c.tenant_id = clear_tenant AND c.id = held.id;
  RETURN true;
END
$function$;

RESET ROLE;
REVOKE CREATE ON SCHEMA people FROM owner_people_clear_candidate;
