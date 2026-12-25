-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0480, up: a candidate names their own referees (ADR 0095). A
-- vacancy says how many it asks for, and the candidate gives them on their
-- own application's page. Naming someone emails nobody: a member still asks
-- for each reference, which is a row in people.reference as before.
--
-- A row never changes. The candidate takes a referee out and names another.

ALTER TABLE people.vacancy ADD COLUMN referees_wanted smallint NOT NULL DEFAULT 0
  CHECK (referees_wanted BETWEEN 0 AND 3);
GRANT INSERT (referees_wanted), UPDATE (referees_wanted) ON people.vacancy TO app_api;

CREATE TABLE people.named_referee (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200)
    CONSTRAINT named_referee_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  email text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 320),
  -- How they know the candidate, in the candidate's words.
  capacity text NOT NULL CHECK (char_length(capacity) BETWEEN 1 AND 200)
    CONSTRAINT named_referee_capacity_text CHECK (capacity !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- The candidate wants to be told before anyone writes to them.
  ask_first boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, candidate_id) REFERENCES people.candidate (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX named_referee_created_by ON people.named_referee (tenant_id, created_by);
CREATE UNIQUE INDEX named_referee_one_each
  ON people.named_referee (tenant_id, candidate_id, lower(email));
SELECT app.enable_tenant_rls('people.named_referee');
CREATE TRIGGER set_created_at BEFORE INSERT ON people.named_referee
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER keep_cleared BEFORE INSERT OR UPDATE ON people.named_referee
  FOR EACH ROW EXECUTE FUNCTION people.keep_cleared('{}', 'candidate_id');
SELECT app.deny_command('people.named_referee', 'UPDATE');
GRANT SELECT, DELETE,
      INSERT (tenant_id, candidate_id, name, email, capacity, ask_first, created_by)
   ON people.named_referee TO app_api;
-- The candidate gave these, so the file made for them holds them.
GRANT SELECT ON people.named_referee TO app_worker;
GRANT SELECT (tenant_id, candidate_id), DELETE
   ON people.named_referee TO owner_people_clear_candidate;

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
  -- What their referees wrote, and who the referees are.
  DELETE FROM people.reference_answer AS w USING people.reference AS f
   WHERE f.tenant_id = clear_tenant AND f.candidate_id = held.id
     AND w.tenant_id = f.tenant_id AND w.reference_id = f.id;
  DELETE FROM people.reference AS f
   WHERE f.tenant_id = clear_tenant AND f.candidate_id = held.id;
  DELETE FROM people.named_referee AS n
   WHERE n.tenant_id = clear_tenant AND n.candidate_id = held.id;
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
