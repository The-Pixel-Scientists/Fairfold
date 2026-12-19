-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0195, up: review questions answered in words, and the names a
-- funder gives its own kinds of review.
--
-- A stage's rubric has criteria that reviewers score (migration 0009) and
-- now questions that they answer in words, such as "What would you ask the
-- applicant at interview?". An answer is never scored and never counts
-- towards a total. A question can be required, so a review is submitted
-- only once it has an answer. Like a score, an answer belongs to its
-- assignment and changes only while that assignment is open; a question
-- that has answers cannot be removed.
--
-- A kind of review is a key on the stage (migration 0133). The five
-- defaults take their words from the tenant's wording; a kind the funder
-- names itself keeps its key for life and its name here, which the funder
-- can change at any time without touching a stage.

CREATE TABLE grants.review_question (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  stage_id uuid NOT NULL,
  label text NOT NULL
    CONSTRAINT review_question_label_length CHECK (char_length(label) BETWEEN 1 AND 200)
    CONSTRAINT review_question_label_text CHECK (label !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  guidance text NOT NULL DEFAULT ''
    CONSTRAINT review_question_guidance_length CHECK (char_length(guidance) <= 1000)
    CONSTRAINT review_question_guidance_text CHECK (guidance !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  required boolean NOT NULL DEFAULT false,
  position integer NOT NULL CHECK (position >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, stage_id, id),
  CONSTRAINT review_question_position_once UNIQUE (tenant_id, stage_id, position)
    DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id, stage_id) REFERENCES grants.stage (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('grants.review_question');
CREATE TRIGGER set_updated_at BEFORE UPDATE ON grants.review_question
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, DELETE,
      INSERT (tenant_id, stage_id, label, guidance, required, position, created_by, updated_by),
      UPDATE (label, guidance, required, position, updated_by)
   ON grants.review_question TO app_api;

CREATE TABLE grants.review_answer (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL,
  stage_id uuid NOT NULL,
  question_id uuid NOT NULL,
  answer text NOT NULL
    CONSTRAINT review_answer_answer_length CHECK (char_length(answer) BETWEEN 1 AND 5000)
    CONSTRAINT review_answer_answer_text CHECK (answer !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT review_answer_once UNIQUE (tenant_id, assignment_id, question_id),
  FOREIGN KEY (tenant_id, assignment_id, stage_id)
    REFERENCES grants.assignment (tenant_id, id, stage_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, stage_id, question_id)
    REFERENCES grants.review_question (tenant_id, stage_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX review_answer_question ON grants.review_answer (tenant_id, question_id);
SELECT app.enable_tenant_rls('grants.review_answer');
CREATE TRIGGER set_updated_at BEFORE UPDATE ON grants.review_answer
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- An answer changes only while its assignment is open, as a score does
-- (migration 0012), and for the same reasons.
CREATE FUNCTION grants.check_review_answer_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  changed grants.review_answer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    changed := OLD;
  ELSE
    changed := NEW;
  END IF;
  PERFORM FROM grants.assignment a
    WHERE a.tenant_id = changed.tenant_id AND a.id = changed.assignment_id
      AND a.status = 'assigned'
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Answers change only while their assignment is open.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NULL;
END
$function$;
CREATE TRIGGER check_review_answer_change AFTER INSERT OR UPDATE OR DELETE
  ON grants.review_answer
  FOR EACH ROW EXECUTE FUNCTION grants.check_review_answer_change();
-- An answer is personal, as a score's comment is (migration 0033): a
-- reviewer's words about the applicant of its assignment's application. No
-- answer is written about an erased applicant, though one may be deleted.
-- The applicant is read with the caller's rights.
CREATE FUNCTION grants.refuse_erased_review_answer()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  applicant uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.answer = OLD.answer
     AND NEW.assignment_id = OLD.assignment_id THEN
    RETURN NEW;
  END IF;
  SELECT a.applicant_person_id INTO applicant
    FROM grants.assignment s
    JOIN grants.application a ON a.tenant_id = s.tenant_id AND a.id = s.application_id
   WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.assignment_id;
  IF party.is_erased(NEW.tenant_id, applicant) THEN
    RAISE EXCEPTION 'An erased applicant''s review answers never change.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER refuse_erased_review_answer
  BEFORE INSERT OR UPDATE OF assignment_id, answer ON grants.review_answer
  FOR EACH ROW EXECUTE FUNCTION grants.refuse_erased_review_answer();
GRANT SELECT, DELETE,
      INSERT (tenant_id, assignment_id, stage_id, question_id, answer, created_by, updated_by),
      UPDATE (answer, updated_by)
   ON grants.review_answer TO app_api;

-- The name of a kind of review the funder named itself. The key has the
-- shape migration 0133 checks on a stage; a default kind is never here.
CREATE TABLE grants.review_kind (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  key text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{0,39}$')
    CONSTRAINT review_kind_not_default CHECK (key NOT IN
      ('assessment', 'due_diligence', 'peer_review', 'committee_readiness', 'closeout')),
  name text NOT NULL
    CONSTRAINT review_kind_name_length CHECK (char_length(name) BETWEEN 1 AND 60)
    CONSTRAINT review_kind_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  PRIMARY KEY (tenant_id, key),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX review_kind_name_once ON grants.review_kind (tenant_id, lower(name));
SELECT app.enable_tenant_rls('grants.review_kind');
SELECT app.deny_command('grants.review_kind', 'DELETE');
CREATE TRIGGER set_updated_at BEFORE UPDATE ON grants.review_kind
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      INSERT (tenant_id, key, name, created_by, updated_by),
      UPDATE (name, updated_by)
   ON grants.review_kind TO app_api;
GRANT SELECT (tenant_id, id, key, name) ON grants.review_kind TO app_worker;

-- Kinds already on a stage that are not defaults get their key in words, as
-- the console showed them before this migration.
INSERT INTO grants.review_kind (tenant_id, key, name, created_by, updated_by)
SELECT DISTINCT ON (s.tenant_id, s.review_kind)
       s.tenant_id, s.review_kind,
       -- A key ending in an underscore (the API allows one) keeps the key as
       -- its name: in words it would end in a space, which the name refuses.
       CASE WHEN right(s.review_kind, 1) = '_' THEN s.review_kind
            ELSE upper(left(replace(s.review_kind, '_', ' '), 1)) || substr(replace(s.review_kind, '_', ' '), 2)
       END,
       s.updated_by, s.updated_by
  FROM grants.stage s
 WHERE s.review_kind NOT IN
       ('assessment', 'due_diligence', 'peer_review', 'committee_readiness', 'closeout')
   AND s.updated_by IS NOT NULL
 ORDER BY s.tenant_id, s.review_kind, s.updated_at DESC;
