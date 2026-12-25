-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0476, up: references for candidates (ADR 0095). Staff ask
-- someone a candidate has named, by email, and that person answers the
-- organisation's own questions on a page their link opens, with no account.
--
-- A link's secret is kept as its SHA-256 hash alone, and only while the
-- answer is waited for. It names the tenant, so app_api finds the row under
-- row-level security in that tenant and nowhere else. Once someone has
-- answered, what they wrote never changes, whoever asks.
--
-- A reference belongs to its candidate: people.clear_candidate() deletes it
-- with everything else held about them, and who gave it goes too.

-- The questions are one more of the organisation's own lists.
ALTER TABLE people.list_item DROP CONSTRAINT list_item_list_check;
ALTER TABLE people.list_item ADD CONSTRAINT list_item_list_check CHECK (
  list IN ('contract', 'heard', 'reason', 'offer_check', 'document', 'reference'));

CREATE TABLE people.reference (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200)
    CONSTRAINT reference_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  email text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 320),
  -- How they know the candidate, in the words of whoever asked.
  capacity text NOT NULL DEFAULT '' CHECK (char_length(capacity) <= 200)
    CONSTRAINT reference_capacity_text CHECK (capacity = '' OR capacity !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  status text NOT NULL DEFAULT 'asked' CHECK (status IN ('asked', 'given', 'declined')),
  token_hash bytea UNIQUE CHECK (octet_length(token_hash) = 32),
  -- When they were last sent a link, how many they have been sent, and when it stops.
  asked_at timestamptz NOT NULL DEFAULT now(),
  asks smallint NOT NULL DEFAULT 1 CHECK (asks BETWEEN 1 AND 5),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '21 days',
  answered_at timestamptz,
  -- When a member first opened what they wrote.
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- The last member to change it: the referee has no account to name.
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT reference_waiting CHECK (
    (status = 'asked') = (token_hash IS NOT NULL) AND (status = 'asked') = (answered_at IS NULL)),
  CONSTRAINT reference_read CHECK (read_at IS NULL OR status <> 'asked'),
  FOREIGN KEY (tenant_id, candidate_id) REFERENCES people.candidate (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX reference_created_by ON people.reference (tenant_id, created_by);
CREATE INDEX reference_updated_by ON people.reference (tenant_id, updated_by);
-- Nobody is asked twice about the same person.
CREATE UNIQUE INDEX reference_one_each ON people.reference (tenant_id, candidate_id, lower(email));
SELECT app.enable_tenant_rls('people.reference');
CREATE TRIGGER set_created_at BEFORE INSERT ON people.reference
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON people.reference
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER keep_cleared BEFORE INSERT OR UPDATE ON people.reference
  FOR EACH ROW EXECUTE FUNCTION people.keep_cleared('{}', 'candidate_id');

-- An answer is final. Only that a member has read it is noted afterwards.
CREATE FUNCTION people.keep_reference()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.status <> 'asked'
     AND pg_catalog.to_jsonb(NEW) - ARRAY['read_at', 'updated_at']
         IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - ARRAY['read_at', 'updated_at'] THEN
    RAISE EXCEPTION 'A reference never changes once it is answered.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION people.keep_reference() FROM PUBLIC;
CREATE TRIGGER keep_reference BEFORE UPDATE ON people.reference
  FOR EACH ROW EXECUTE FUNCTION people.keep_reference();

GRANT SELECT, DELETE,
      INSERT (tenant_id, candidate_id, name, email, capacity, token_hash, created_by, updated_by),
      UPDATE (status, token_hash, asked_at, asks, expires_at, answered_at, read_at, updated_by)
   ON people.reference TO app_api;

-- Each question as it was asked, and what they wrote. A change to the
-- organisation's list changes nothing here.
CREATE TABLE people.reference_answer (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_id uuid NOT NULL,
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 100),
  question text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 100),
  answer text NOT NULL DEFAULT '' CHECK (char_length(answer) <= 4000)
    CONSTRAINT reference_answer_text CHECK (answer = '' OR answer !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT reference_answer_place UNIQUE (tenant_id, reference_id, position),
  FOREIGN KEY (tenant_id, reference_id) REFERENCES people.reference (tenant_id, id)
    ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('people.reference_answer');
CREATE TRIGGER set_created_at BEFORE INSERT ON people.reference_answer
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON people.reference_answer
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE FUNCTION people.keep_reference_answer()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF EXISTS (SELECT FROM people.reference AS r
               JOIN people.candidate AS c
                 ON c.tenant_id = r.tenant_id AND c.id = r.candidate_id
              WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.reference_id
                AND (c.cleared_at IS NOT NULL
                     OR (c.person_id IS NOT NULL
                         AND party.is_erased(NEW.tenant_id, c.person_id)))) THEN
    RAISE EXCEPTION 'A cleared candidate''s record never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  -- A reference the caller cannot see is left to row-level security and the foreign key.
  IF EXISTS (SELECT FROM people.reference AS r
              WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.reference_id
                AND r.status <> 'asked') THEN
    RAISE EXCEPTION 'A reference never changes once it is answered.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION people.keep_reference_answer() FROM PUBLIC;
CREATE TRIGGER keep_reference_answer BEFORE INSERT OR UPDATE ON people.reference_answer
  FOR EACH ROW EXECUTE FUNCTION people.keep_reference_answer();
GRANT SELECT, DELETE,
      INSERT (tenant_id, reference_id, position, question),
      UPDATE (answer)
   ON people.reference_answer TO app_api;

GRANT SELECT (tenant_id, id, candidate_id), DELETE
   ON people.reference TO owner_people_clear_candidate;
GRANT SELECT (tenant_id, reference_id), DELETE
   ON people.reference_answer TO owner_people_clear_candidate;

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
