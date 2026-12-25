-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0478, up: a group talks about a meeting's papers before it meets
-- (ADR 0091). A trustee who reads the pack in the portal asks a question
-- there, staff answer it, and the whole group reads both. It is the same
-- shape as a comment on a proposal (migration 0471), and it stops taking
-- comments when the meeting does: once its minutes are approved.
--
-- The cap copies the contracts in modules/governance/src/contracts/comments.ts;
-- test/governance/contracts.test.ts reads it back.

-- A member of the group is named by their person, and staff by the account
-- that wrote it. It is never edited; erasing the person clears what they said.
CREATE TABLE governance.meeting_comment (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id uuid NOT NULL,
  person_id uuid,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000)
    CONSTRAINT meeting_comment_body_text CHECK (body !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, meeting_id) REFERENCES governance.meeting (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX meeting_comment_meeting
  ON governance.meeting_comment (tenant_id, meeting_id, created_at);
CREATE INDEX meeting_comment_person ON governance.meeting_comment (tenant_id, person_id)
  WHERE person_id IS NOT NULL;
CREATE INDEX meeting_comment_created_by ON governance.meeting_comment (tenant_id, created_by);
SELECT app.enable_tenant_rls('governance.meeting_comment');
SELECT app.deny_command('governance.meeting_comment', 'DELETE');

-- Reads the meeting as the caller, holding it until the comment is in. One
-- the caller cannot see is left to the foreign key.
CREATE FUNCTION governance.refuse_closed_meeting_comment()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  open boolean;
BEGIN
  SELECT m.status <> 'cancelled' AND m.minutes_approved_at IS NULL INTO open
    FROM governance.meeting m
   WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.meeting_id
     FOR SHARE;
  IF NOT open THEN
    RAISE EXCEPTION 'A meeting that is cancelled, or whose minutes are approved, takes no more comments.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION governance.refuse_closed_meeting_comment() FROM PUBLIC;

CREATE TRIGGER set_created_at BEFORE INSERT ON governance.meeting_comment
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER refuse_closed BEFORE INSERT ON governance.meeting_comment
  FOR EACH ROW EXECUTE FUNCTION governance.refuse_closed_meeting_comment();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id
  ON governance.meeting_comment
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
CREATE TRIGGER keep_erased BEFORE UPDATE ON governance.meeting_comment
  FOR EACH ROW EXECUTE FUNCTION governance.keep_erased('person_id', '{"body": "erased"}');
-- person_id moves in a merge, and nothing else does.
GRANT SELECT, INSERT (tenant_id, meeting_id, person_id, body, created_by), UPDATE (person_id)
   ON governance.meeting_comment TO app_api;
GRANT SELECT, UPDATE (body) ON governance.meeting_comment TO app_worker;
