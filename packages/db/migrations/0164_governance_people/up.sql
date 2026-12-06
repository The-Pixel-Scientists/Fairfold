-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0164, up: the people in governance (ADR 0016, ADR 0027): who
-- sits on a board, the interests a person has declared, and how each
-- member voted on a decision. Lists and caps copy the contracts in
-- modules/governance/src/contracts; test/governance/contracts.test.ts
-- reads them back.
--
-- These are the governance tables that name a party. Each names a person
-- in party.person, so subject access finds the rows, a merge moves them to
-- the surviving person, and no row is added for an erased person. A
-- member's role and an interest's nature are the tenant's own words.
--
-- Erasure: a seat and a vote hold ids, a role, dates and a choice, so they
-- stay as the record of how the board was made up and how it decided, and
-- name nobody once the party is erased. An interest's nature and summary
-- are about the person, so the erasure job writes 'erased' over both.
-- It does that as app_worker with a column right, not through a definer
-- function: the worker may write those two columns and no other, and
-- governance.keep_erased() lets nothing else change for an erased person.
--
-- Every table is a tenant table under app.enable_tenant_rls(), with column
-- grants. app_api may change person_id only so a merge can move a row.
-- app_worker reads the rows for a subject access export.

GRANT USAGE ON SCHEMA governance TO app_worker;

-- Once a row's person is erased, it changes only to the erased values
-- given as the second argument, as assure.keep_erased() does. The first
-- argument is the column that names the person.
CREATE FUNCTION governance.keep_erased()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  erased CONSTANT jsonb := TG_ARGV[1]::jsonb;
  new_row CONSTANT jsonb := pg_catalog.to_jsonb(NEW);
  old_row CONSTANT jsonb := pg_catalog.to_jsonb(OLD);
BEGIN
  IF NOT EXISTS (
       SELECT FROM pg_catalog.jsonb_each(new_row) AS n
        WHERE n.value IS DISTINCT FROM old_row -> n.key
          AND (NOT erased ? n.key OR n.value IS DISTINCT FROM erased -> n.key)) THEN
    RETURN NEW;
  END IF;
  IF party.is_erased(OLD.tenant_id, (old_row ->> TG_ARGV[0])::uuid) THEN
    RAISE EXCEPTION 'An erased party''s data never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;

-- A person's seat on a board. role is the tenant's own word for it. A
-- person holds one open seat on a board at a time; an ended seat stays as
-- the record of the term.
CREATE TABLE governance.board_member (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id uuid NOT NULL,
  person_id uuid NOT NULL,
  role text NOT NULL DEFAULT 'Member' CHECK (char_length(role) BETWEEN 1 AND 100)
    CONSTRAINT board_member_role_text CHECK (role !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  started_on date,
  ended_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT board_member_term CHECK (ended_on >= started_on),
  FOREIGN KEY (tenant_id, board_id) REFERENCES governance.board (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX board_member_open
  ON governance.board_member (tenant_id, board_id, person_id) WHERE ended_on IS NULL;
CREATE INDEX board_member_person ON governance.board_member (tenant_id, person_id);
SELECT app.enable_tenant_rls('governance.board_member');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.board_member
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON governance.board_member
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id
  ON governance.board_member
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
GRANT SELECT, DELETE,
      INSERT (tenant_id, board_id, person_id, role, started_on, ended_on, created_by, updated_by),
      UPDATE (person_id, role, started_on, ended_on, updated_by)
   ON governance.board_member TO app_api;
GRANT SELECT ON governance.board_member TO app_worker;

-- An interest a person has declared: the tenant's own word for its nature,
-- and what it is. An interest that no longer holds is ended, not removed,
-- so the register shows what was known when a decision was made.
CREATE TABLE governance.declared_interest (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id uuid NOT NULL,
  nature text NOT NULL CHECK (char_length(nature) BETWEEN 1 AND 100)
    CONSTRAINT declared_interest_nature_text CHECK (nature !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  summary text NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 2000)
    CONSTRAINT declared_interest_summary_text CHECK (summary !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  declared_on date NOT NULL,
  ended_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT declared_interest_term CHECK (ended_on >= declared_on),
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX declared_interest_person ON governance.declared_interest (tenant_id, person_id);
SELECT app.enable_tenant_rls('governance.declared_interest');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.declared_interest
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON governance.declared_interest
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id
  ON governance.declared_interest
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
CREATE TRIGGER keep_erased BEFORE UPDATE ON governance.declared_interest
  FOR EACH ROW
  EXECUTE FUNCTION governance.keep_erased('person_id', '{"nature": "erased", "summary": "erased"}');
GRANT SELECT, DELETE,
      INSERT (tenant_id, person_id, nature, summary, declared_on, ended_on, created_by,
              updated_by),
      UPDATE (person_id, nature, summary, declared_on, ended_on, updated_by)
   ON governance.declared_interest TO app_api;
GRANT SELECT, UPDATE (nature, summary) ON governance.declared_interest TO app_worker;

-- A vote names its decision. Nothing is added to or removed from the votes
-- of a decision made at a meeting whose minutes are approved. A change of
-- person_id, which only a merge makes, passes: the vote is the same
-- person's. Reads the decision and its meeting as the caller.
CREATE FUNCTION governance.refuse_approved_vote()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  changed record;
  approved timestamptz;
BEGIN
  IF TG_OP = 'DELETE' THEN changed := OLD; ELSE changed := NEW; END IF;
  SELECT m.minutes_approved_at INTO approved
    FROM governance.decision_record d
    JOIN governance.meeting m ON m.tenant_id = d.tenant_id AND m.id = d.meeting_id
   WHERE d.tenant_id = changed.tenant_id AND d.id = changed.decision_id
     FOR SHARE OF m;
  IF approved IS NOT NULL THEN
    RAISE EXCEPTION 'A meeting with approved minutes never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN changed;
END
$function$;

-- How one person voted on a decision, or that they took no part because
-- of an interest. The server replaces a decision's votes together, and
-- they go with the decision if it is removed.
CREATE TABLE governance.vote (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  decision_id uuid NOT NULL,
  person_id uuid NOT NULL,
  choice text NOT NULL CHECK (choice IN ('for', 'against', 'abstained', 'recused')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, decision_id, person_id),
  FOREIGN KEY (tenant_id, decision_id) REFERENCES governance.decision_record (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX vote_person ON governance.vote (tenant_id, person_id);
SELECT app.enable_tenant_rls('governance.vote');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.vote
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER refuse_approved BEFORE INSERT OR DELETE ON governance.vote
  FOR EACH ROW EXECUTE FUNCTION governance.refuse_approved_vote();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id ON governance.vote
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
GRANT SELECT, DELETE, INSERT (tenant_id, decision_id, person_id, choice), UPDATE (person_id)
   ON governance.vote TO app_api;
GRANT SELECT ON governance.vote TO app_worker;
