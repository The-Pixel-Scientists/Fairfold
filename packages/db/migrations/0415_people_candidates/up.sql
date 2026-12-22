-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0415, up: the people who apply (ADR 0077): their applications,
-- the panel's scores, interviews, offers, equality monitoring answers and
-- the emails that say there is news.
--
-- people.candidate ties one person in the shared record to one vacancy. It
-- holds no name or address: party does. Every other row about them names
-- their candidate row, so subject access, erasure and a merge reach them one
-- way. A panel that shortlists blind knows a candidate by their number.
--
-- An unsuccessful candidate's record is cleared when the organisation's time
-- for keeping it is up, and at once if they are erased: what they sent, what
-- anyone wrote about them and their link to a person all go. What stays is a
-- numbered row with its dates and stages, so figures over time still add up.
--
-- Monitoring answers are special category data under their own consent (ADR
-- 0032). Only the module's monitoring folder reads people.monitoring_response,
-- and nothing points at it.

CREATE TABLE people.candidate (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vacancy_id uuid NOT NULL,
  -- What the panel knows them by: 1, 2, 3 in the order they applied.
  number integer NOT NULL CHECK (number > 0),
  person_id uuid,
  source text NOT NULL CHECK (source IN ('portal', 'staff')),
  -- Where they heard of the job.
  heard_id uuid,
  response_id uuid,
  -- What they sent, for a vacancy with no form.
  message text NOT NULL DEFAULT '' CHECK (char_length(message) <= 4000)
    CONSTRAINT candidate_message_text CHECK (message = '' OR message !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- Staff's working note. The panel does not see it.
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000)
    CONSTRAINT candidate_note_text CHECK (note = '' OR note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  stage_id uuid NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  cleared_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, vacancy_id, number),
  CONSTRAINT candidate_cleared CHECK (
    CASE WHEN cleared_at IS NULL THEN person_id IS NOT NULL
    ELSE person_id IS NULL AND response_id IS NULL AND message = '' AND note = ''
         AND ended_at IS NOT NULL END),
  FOREIGN KEY (tenant_id, vacancy_id) REFERENCES people.vacancy (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, heard_id) REFERENCES people.list_item (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, stage_id) REFERENCES people.stage (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, response_id) REFERENCES forms.response (tenant_id, id)
    ON DELETE SET NULL (response_id)
);
CREATE INDEX candidate_created_by ON people.candidate (tenant_id, created_by);
CREATE INDEX candidate_updated_by ON people.candidate (tenant_id, updated_by);
SELECT app.enable_tenant_rls('people.candidate');
CREATE TRIGGER set_created_at BEFORE INSERT ON people.candidate
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON people.candidate
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE UNIQUE INDEX candidate_one_open ON people.candidate (tenant_id, vacancy_id, person_id)
  WHERE ended_at IS NULL AND person_id IS NOT NULL;
CREATE INDEX candidate_stage ON people.candidate (tenant_id, stage_id, vacancy_id);
CREATE INDEX candidate_person ON people.candidate (tenant_id, person_id) WHERE person_id IS NOT NULL;
CREATE INDEX candidate_heard ON people.candidate (tenant_id, heard_id) WHERE heard_id IS NOT NULL;
CREATE INDEX candidate_applied ON people.candidate (tenant_id, applied_at DESC, id);
CREATE INDEX candidate_to_clear ON people.candidate (tenant_id, ended_at)
  WHERE ended_at IS NOT NULL AND cleared_at IS NULL;
CREATE UNIQUE INDEX candidate_response ON people.candidate (tenant_id, response_id)
  WHERE response_id IS NOT NULL;
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id ON people.candidate
  FOR EACH ROW WHEN (NEW.person_id IS NOT NULL)
  EXECUTE FUNCTION party.refuse_erased_party('person_id');

-- Once a candidate is cleared or their person erased, no row about them is
-- added, and one that is there changes only to the cleared values given as
-- the first argument. The second says how the row names its candidate, and a
-- third and fourth may name columns that take their time once. A candidate the
-- caller cannot see is left to row-level security and the foreign key.
CREATE FUNCTION people.keep_cleared()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  cleared CONSTANT jsonb := TG_ARGV[0]::jsonb;
  new_row CONSTANT jsonb := pg_catalog.to_jsonb(NEW) - 'updated_at';
  old_row CONSTANT jsonb := pg_catalog.to_jsonb(OLD) - 'updated_at';
  named uuid := (COALESCE(old_row, new_row) ->> TG_ARGV[1])::uuid;
  person uuid;
  gone boolean;
BEGIN
  IF named IS NULL AND TG_OP = 'UPDATE' THEN
    named := (new_row ->> TG_ARGV[1])::uuid;
  END IF;
  IF named IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NOT EXISTS (
       SELECT FROM pg_catalog.jsonb_each(new_row) AS n
        WHERE n.value IS DISTINCT FROM old_row -> n.key
          AND (NOT cleared ? n.key OR n.value IS DISTINCT FROM cleared -> n.key)
          AND NOT (n.key = ANY (TG_ARGV[2:]) AND old_row -> n.key = 'null')) THEN
    RETURN NEW;
  END IF;
  IF TG_ARGV[1] = 'sheet_id' THEN
    SELECT s.candidate_id INTO named
      FROM people.sheet AS s WHERE s.tenant_id = NEW.tenant_id AND s.id = named;
  END IF;
  SELECT c.person_id, c.cleared_at IS NOT NULL INTO person, gone
    FROM people.candidate AS c WHERE c.tenant_id = NEW.tenant_id AND c.id = named;
  IF gone OR (person IS NOT NULL AND party.is_erased(NEW.tenant_id, person)) THEN
    RAISE EXCEPTION 'A cleared candidate''s record never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_cleared BEFORE UPDATE ON people.candidate
  FOR EACH ROW EXECUTE FUNCTION people.keep_cleared(
    '{"person_id": null, "response_id": null, "message": "", "note": ""}', 'id',
    'cleared_at', 'ended_at');
SELECT app.deny_command('people.candidate', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, vacancy_id, number, person_id, source, heard_id, response_id, message, note,
              stage_id, created_by, updated_by),
      UPDATE (person_id, heard_id, response_id, message, note, stage_id, ended_at, updated_by)
   ON people.candidate TO app_api;
GRANT SELECT ON people.candidate TO app_worker;

-- Each move from stage to stage: who made it, when and why. This is the
-- record of how every choice was made, so only its note is ever cleared.
CREATE TABLE people.stage_move (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL,
  from_stage_id uuid,
  to_stage_id uuid NOT NULL,
  reason_id uuid,
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000)
    CONSTRAINT stage_move_note_text CHECK (note = '' OR note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, candidate_id) REFERENCES people.candidate (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, from_stage_id) REFERENCES people.stage (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, to_stage_id) REFERENCES people.stage (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, reason_id) REFERENCES people.list_item (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX stage_move_created_by ON people.stage_move (tenant_id, created_by);
SELECT app.enable_tenant_rls('people.stage_move');
CREATE TRIGGER set_created_at BEFORE INSERT ON people.stage_move
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE INDEX stage_move_candidate ON people.stage_move (tenant_id, candidate_id, created_at);
CREATE INDEX stage_move_from ON people.stage_move (tenant_id, from_stage_id)
  WHERE from_stage_id IS NOT NULL;
CREATE INDEX stage_move_to ON people.stage_move (tenant_id, to_stage_id, created_at);
CREATE INDEX stage_move_reason ON people.stage_move (tenant_id, reason_id)
  WHERE reason_id IS NOT NULL;
CREATE TRIGGER keep_cleared BEFORE INSERT OR UPDATE ON people.stage_move
  FOR EACH ROW EXECUTE FUNCTION people.keep_cleared('{"note": ""}', 'candidate_id');
SELECT app.deny_command('people.stage_move', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, candidate_id, from_stage_id, to_stage_id, reason_id, note, created_by)
   ON people.stage_move TO app_api;
GRANT SELECT ON people.stage_move TO app_worker;

SELECT app.deny_command('people.stage_move', 'UPDATE');

-- One panel member's scores for one candidate, at shortlisting or interview.
-- Nobody else on the panel sees it until they have sent their own. A sent
-- sheet is fixed unless whoever runs the vacancy sends it back.
CREATE TABLE people.sheet (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL,
  panel_member_id uuid NOT NULL,
  step text NOT NULL CHECK (step IN ('sift', 'interview')),
  comment text NOT NULL DEFAULT '' CHECK (char_length(comment) <= 2000)
    CONSTRAINT sheet_comment_text CHECK (comment = '' OR comment !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  submitted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, candidate_id, panel_member_id, step),
  FOREIGN KEY (tenant_id, candidate_id) REFERENCES people.candidate (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, panel_member_id) REFERENCES people.panel_member (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX sheet_created_by ON people.sheet (tenant_id, created_by);
CREATE INDEX sheet_updated_by ON people.sheet (tenant_id, updated_by);
SELECT app.enable_tenant_rls('people.sheet');
CREATE TRIGGER set_created_at BEFORE INSERT ON people.sheet
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON people.sheet
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX sheet_panel_member ON people.sheet (tenant_id, panel_member_id);
CREATE FUNCTION people.keep_sent_sheet()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.submitted_at IS NOT NULL AND NEW.submitted_at IS NOT NULL
     AND ((NEW.comment <> OLD.comment AND NEW.comment <> '')
          OR (NEW.submitted_at, NEW.candidate_id, NEW.panel_member_id, NEW.step)
             IS DISTINCT FROM
             (OLD.submitted_at, OLD.candidate_id, OLD.panel_member_id, OLD.step)) THEN
    RAISE EXCEPTION 'Scores that were sent are fixed.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sheet_sent';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_sent_sheet BEFORE UPDATE ON people.sheet
  FOR EACH ROW EXECUTE FUNCTION people.keep_sent_sheet();
CREATE TRIGGER keep_cleared BEFORE INSERT OR UPDATE ON people.sheet
  FOR EACH ROW EXECUTE FUNCTION people.keep_cleared('{"comment": ""}', 'candidate_id');
SELECT app.deny_command('people.sheet', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, candidate_id, panel_member_id, step, comment, created_by, updated_by),
      UPDATE (comment, submitted_at, updated_by)
   ON people.sheet TO app_api;
GRANT SELECT ON people.sheet TO app_worker;

CREATE TABLE people.score (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sheet_id uuid NOT NULL,
  criterion_id uuid NOT NULL,
  score integer NOT NULL CHECK (score BETWEEN 0 AND 10),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000)
    CONSTRAINT score_note_text CHECK (note = '' OR note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, sheet_id, criterion_id),
  FOREIGN KEY (tenant_id, sheet_id) REFERENCES people.sheet (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, criterion_id) REFERENCES people.criterion (tenant_id, id)
    ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('people.score');
CREATE TRIGGER set_created_at BEFORE INSERT ON people.score
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON people.score
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX score_criterion ON people.score (tenant_id, criterion_id);
-- A score changes only while its sheet has not been sent. Its note may be cleared at any time.
CREATE FUNCTION people.keep_sent_score()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.note = '' AND
     (NEW.sheet_id, NEW.criterion_id, NEW.score)
     IS NOT DISTINCT FROM (OLD.sheet_id, OLD.criterion_id, OLD.score) THEN
    RETURN NEW;
  END IF;
  PERFORM FROM people.sheet AS s
    WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.sheet_id AND s.submitted_at IS NOT NULL;
  IF FOUND THEN
    RAISE EXCEPTION 'Scores that were sent are fixed.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sheet_sent';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_sent_score BEFORE INSERT OR UPDATE ON people.score
  FOR EACH ROW EXECUTE FUNCTION people.keep_sent_score();
CREATE TRIGGER keep_cleared BEFORE INSERT OR UPDATE ON people.score
  FOR EACH ROW EXECUTE FUNCTION people.keep_cleared('{"note": ""}', 'sheet_id');
SELECT app.deny_command('people.score', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, sheet_id, criterion_id, score, note),
      UPDATE (score, note)
   ON people.score TO app_api;
GRANT SELECT ON people.score TO app_worker;

-- A time someone can be interviewed. A candidate at the slot's stage takes one
-- on the portal, or a member gives them one.
CREATE TABLE people.slot (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vacancy_id uuid NOT NULL,
  stage_id uuid NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  place text NOT NULL DEFAULT '' CHECK (char_length(place) <= 300)
    CONSTRAINT slot_place_text CHECK (place = '' OR place !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  candidate_id uuid,
  booked_at timestamptz,
  outcome text CHECK (outcome IN ('came', 'missed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT slot_times CHECK (ends_at > starts_at AND ends_at <= starts_at + interval '1 day'),
  CONSTRAINT slot_booked CHECK (
    (candidate_id IS NULL) = (booked_at IS NULL) AND (outcome IS NULL OR candidate_id IS NOT NULL)),
  FOREIGN KEY (tenant_id, vacancy_id) REFERENCES people.vacancy (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, stage_id) REFERENCES people.stage (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, candidate_id) REFERENCES people.candidate (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX slot_created_by ON people.slot (tenant_id, created_by);
CREATE INDEX slot_updated_by ON people.slot (tenant_id, updated_by);
SELECT app.enable_tenant_rls('people.slot');
CREATE TRIGGER set_created_at BEFORE INSERT ON people.slot
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON people.slot
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX slot_vacancy ON people.slot (tenant_id, vacancy_id, starts_at);
CREATE INDEX slot_stage ON people.slot (tenant_id, stage_id);
CREATE INDEX slot_starts_at ON people.slot (tenant_id, starts_at);
CREATE UNIQUE INDEX slot_one_each ON people.slot (tenant_id, candidate_id, stage_id)
  WHERE candidate_id IS NOT NULL;
CREATE TRIGGER keep_cleared BEFORE INSERT OR UPDATE ON people.slot
  FOR EACH ROW EXECUTE FUNCTION people.keep_cleared('{"candidate_id": null, "booked_at": null}', 'candidate_id');
GRANT SELECT, DELETE,
      INSERT (tenant_id, vacancy_id, stage_id, starts_at, ends_at, place, candidate_id, booked_at,
              created_by, updated_by),
      UPDATE (starts_at, ends_at, place, candidate_id, booked_at, outcome, updated_by)
   ON people.slot TO app_api;
GRANT SELECT ON people.slot TO app_worker;

-- An offer of the job, and the candidate's answer.
CREATE TABLE people.offer (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'made'
    CHECK (status IN ('made', 'accepted', 'declined', 'withdrawn')),
  salary_minor bigint CHECK (salary_minor BETWEEN 0 AND 100000000000),
  currency text CHECK (currency ~ '^[A-Z]{3}$'),
  salary_per text NOT NULL DEFAULT 'year' CHECK (salary_per IN ('year', 'month', 'day', 'hour')),
  starts_on date,
  reply_by date,
  -- What the candidate reads with it.
  terms text NOT NULL DEFAULT '' CHECK (char_length(terms) <= 4000)
    CONSTRAINT offer_terms_text CHECK (terms = '' OR terms !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  answered_at timestamptz,
  answer_note text NOT NULL DEFAULT '' CHECK (char_length(answer_note) <= 1000)
    CONSTRAINT offer_answer_note_text CHECK (answer_note = '' OR answer_note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT offer_salary CHECK ((salary_minor IS NULL) = (currency IS NULL)),
  CONSTRAINT offer_answered CHECK ((status IN ('accepted', 'declined')) = (answered_at IS NOT NULL)),
  FOREIGN KEY (tenant_id, candidate_id) REFERENCES people.candidate (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX offer_created_by ON people.offer (tenant_id, created_by);
CREATE INDEX offer_updated_by ON people.offer (tenant_id, updated_by);
SELECT app.enable_tenant_rls('people.offer');
CREATE TRIGGER set_created_at BEFORE INSERT ON people.offer
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON people.offer
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX offer_candidate ON people.offer (tenant_id, candidate_id, created_at);
CREATE UNIQUE INDEX offer_one_open ON people.offer (tenant_id, candidate_id)
  WHERE status IN ('made', 'accepted');
CREATE TRIGGER keep_cleared BEFORE INSERT OR UPDATE ON people.offer
  FOR EACH ROW EXECUTE FUNCTION people.keep_cleared(
    '{"terms": "", "answer_note": "", "status": "withdrawn"}', 'candidate_id');
SELECT app.deny_command('people.offer', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, candidate_id, salary_minor, currency, salary_per, starts_on, reply_by, terms,
              created_by, updated_by),
      UPDATE (status, starts_on, reply_by, answered_at, answer_note, updated_by)
   ON people.offer TO app_api;
GRANT SELECT ON people.offer TO app_worker;

-- What the organisation checks before someone starts, such as their right to
-- work: that it was seen, by whom, when and at what level. The document and
-- what it says are never stored (ADR 0041), and there is no column for them.
CREATE TABLE people.offer_check (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL,
  item_id uuid NOT NULL,
  level text NOT NULL DEFAULT '' CHECK (char_length(level) <= 60)
    CONSTRAINT offer_check_level_text CHECK (level = '' OR level !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  seen_on date,
  seen_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, candidate_id, item_id),
  CONSTRAINT offer_check_seen CHECK (
    (seen_on IS NULL) = (seen_by IS NULL) AND (seen_on IS NOT NULL OR level = '')),
  FOREIGN KEY (tenant_id, candidate_id) REFERENCES people.candidate (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, item_id) REFERENCES people.list_item (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, seen_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX offer_check_created_by ON people.offer_check (tenant_id, created_by);
CREATE INDEX offer_check_updated_by ON people.offer_check (tenant_id, updated_by);
SELECT app.enable_tenant_rls('people.offer_check');
CREATE TRIGGER set_created_at BEFORE INSERT ON people.offer_check
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON people.offer_check
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX offer_check_item ON people.offer_check (tenant_id, item_id);
CREATE INDEX offer_check_seen_by ON people.offer_check (tenant_id, seen_by)
  WHERE seen_by IS NOT NULL;
CREATE TRIGGER keep_cleared BEFORE INSERT OR UPDATE ON people.offer_check
  FOR EACH ROW EXECUTE FUNCTION people.keep_cleared('{}', 'candidate_id');
SELECT app.deny_command('people.offer_check', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, candidate_id, item_id, created_by, updated_by),
      UPDATE (level, seen_on, seen_by, updated_by)
   ON people.offer_check TO app_api;
GRANT SELECT ON people.offer_check TO app_worker;

-- A file the candidate sent, such as their CV: one link each, and removing
-- the link releases the file for the sweep to delete (ADR 0030, ADR 0047).
CREATE TABLE people.document (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL,
  item_id uuid NOT NULL,
  file_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, file_id),
  FOREIGN KEY (tenant_id, candidate_id) REFERENCES people.candidate (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, item_id) REFERENCES people.list_item (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, file_id) REFERENCES app.file (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX document_created_by ON people.document (tenant_id, created_by);
SELECT app.enable_tenant_rls('people.document');
CREATE TRIGGER set_created_at BEFORE INSERT ON people.document
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE INDEX document_candidate ON people.document (tenant_id, candidate_id, item_id);
CREATE INDEX document_item ON people.document (tenant_id, item_id);
CREATE FUNCTION people.keep_document()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM app.link_file(NEW.file_id);
  ELSE
    PERFORM app.release_file(OLD.file_id);
  END IF;
  RETURN NULL;
END
$function$;
CREATE TRIGGER keep_document AFTER INSERT OR DELETE ON people.document
  FOR EACH ROW EXECUTE FUNCTION people.keep_document();
CREATE TRIGGER keep_cleared BEFORE INSERT ON people.document
  FOR EACH ROW EXECUTE FUNCTION people.keep_cleared('{}', 'candidate_id');

SELECT app.deny_command('people.document', 'UPDATE');
GRANT SELECT, DELETE, INSERT (tenant_id, candidate_id, item_id, file_id, created_by)
   ON people.document TO app_api;
GRANT SELECT ON people.document TO app_worker;

-- Equality monitoring answers, apart from the application (ADR 0032). One
-- response each, answered against the questions named in it. A changed answer
-- is a withdrawal and a new response, so a row never changes.
CREATE TABLE people.monitoring_response (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vacancy_id uuid NOT NULL,
  candidate_id uuid NOT NULL,
  questions text[] NOT NULL
    CONSTRAINT monitoring_response_questions CHECK (
      cardinality(questions) BETWEEN 1 AND 20 AND array_position(questions, NULL) IS NULL),
  answers jsonb NOT NULL
    CONSTRAINT monitoring_response_answers CHECK (
      jsonb_typeof(answers) = 'object' AND octet_length(answers::text) <= 10000),
  privacy_notice_version text NOT NULL CHECK (privacy_notice_version ~ '^[0-9]{1,4}\.[0-9]{1,4}$'),
  consent_given_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, candidate_id),
  FOREIGN KEY (tenant_id, vacancy_id) REFERENCES people.vacancy (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, candidate_id) REFERENCES people.candidate (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX monitoring_response_vacancy ON people.monitoring_response (tenant_id, vacancy_id);
SELECT app.enable_tenant_rls('people.monitoring_response');
CREATE TRIGGER keep_cleared BEFORE INSERT OR UPDATE ON people.monitoring_response
  FOR EACH ROW EXECUTE FUNCTION people.keep_cleared('{}', 'candidate_id');
GRANT SELECT, DELETE,
      INSERT (tenant_id, vacancy_id, candidate_id, questions, answers, privacy_notice_version)
   ON people.monitoring_response TO app_api;
SELECT app.deny_command('people.monitoring_response', 'UPDATE');
GRANT SELECT ON people.monitoring_response TO app_worker;

-- An email that says there is news of an application, and nothing of what it
-- is: the candidate signs in to read it.
CREATE TABLE people.notice (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('received', 'moved', 'interview', 'offer')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'skipped', 'failed')),
  outcome_code text CHECK (outcome_code IN ('no_recipient', 'delivery_failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT notice_outcome CHECK ((status IN ('pending', 'sent')) = (outcome_code IS NULL)),
  FOREIGN KEY (tenant_id, candidate_id) REFERENCES people.candidate (tenant_id, id)
    ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('people.notice');
CREATE TRIGGER set_created_at BEFORE INSERT ON people.notice
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON people.notice
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX notice_candidate ON people.notice (tenant_id, candidate_id, created_at);
CREATE TRIGGER keep_cleared BEFORE INSERT ON people.notice
  FOR EACH ROW EXECUTE FUNCTION people.keep_cleared('{}', 'candidate_id');
SELECT app.deny_command('people.notice', 'DELETE');
GRANT SELECT, INSERT (tenant_id, candidate_id, kind) ON people.notice TO app_api;
GRANT SELECT, UPDATE (status, outcome_code) ON people.notice TO app_worker;

SELECT pgboss.create_queue('platform.people_fan_out.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('platform.people_fan_out',
  '{"policy": "standard", "deadLetter": "platform.people_fan_out.dead"}');
SELECT pgboss.create_queue('people.clear_scan.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('people.clear_scan',
  '{"policy": "standard", "deadLetter": "people.clear_scan.dead"}');
SELECT pgboss.create_queue('people.notice_send.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('people.notice_send',
  '{"policy": "exclusive", "deadLetter": "people.notice_send.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('platform.people_fan_out.dead', 'platform'), ('platform.people_fan_out', 'platform'),
         ('people.clear_scan.dead', 'tenant'), ('people.clear_scan', 'tenant'),
         ('people.notice_send.dead', 'tenant'), ('people.notice_send', 'tenant');
