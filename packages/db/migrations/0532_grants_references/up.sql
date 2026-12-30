-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0532, up: references for applicants (ADR 0117).
--
-- A round can ask each applicant to name people who can speak for them.
-- Staff ask one of them, or anyone else, by email, and that person answers
-- the organisation's own questions on a page their link opens, with no
-- account. It is the way Recruitment asks for one (ADR 0095).
--
-- - grants.round_entry.referees_wanted: how many the round asks for.
-- - grants.reference_setting: the questions, one row for each tenant that
--   has changed what ships.
-- - grants.named_referee: who an applicant has named. Naming someone emails
--   nobody.
-- - grants.reference and grants.reference_answer: who was asked, what they
--   were asked and what they wrote.
--
-- A link's secret is kept as its SHA-256 hash alone, and only while the
-- answer is waited for. It names the tenant, so app_api finds the row under
-- row-level security in that tenant and nowhere else. Once someone has
-- answered, what they wrote never changes. All of it goes when the applicant
-- is erased, and nothing is added about them afterwards.

ALTER TABLE grants.round_entry
  ADD COLUMN referees_wanted smallint NOT NULL DEFAULT 0 CHECK (referees_wanted BETWEEN 0 AND 3);
GRANT INSERT (referees_wanted), UPDATE (referees_wanted) ON grants.round_entry TO app_api;

CREATE TABLE grants.reference_setting (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- In the order they are asked. None means nobody can be asked.
  questions text[] NOT NULL
    CONSTRAINT reference_setting_questions CHECK (
      cardinality(questions) <= 20 AND array_position(questions, NULL) IS NULL
      AND array_position(questions, '') IS NULL
      AND char_length(array_to_string(questions, '')) <= 6000)
    CONSTRAINT reference_setting_questions_plain CHECK (
      array_to_string(questions, ' ') !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT reference_setting_once UNIQUE (tenant_id),
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX reference_setting_updated_by ON grants.reference_setting (tenant_id, updated_by);
SELECT app.enable_tenant_rls('grants.reference_setting');
SELECT app.deny_command('grants.reference_setting', 'DELETE');
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON grants.reference_setting
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, INSERT (tenant_id, questions, updated_by), UPDATE (questions, updated_by)
   ON grants.reference_setting TO app_api;

-- Nothing is added or changed about an erased applicant.
CREATE FUNCTION grants.keep_reference_erased()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  about uuid;
  erased boolean;
BEGIN
  IF TG_TABLE_NAME = 'reference_answer' THEN
    SELECT r.application_id INTO about
      FROM grants.reference AS r
     WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.reference_id;
  ELSE
    about := NEW.application_id;
  END IF;
  SELECT party.is_erased(a.tenant_id, a.applicant_person_id) INTO erased
    FROM grants.application AS a
   WHERE a.tenant_id = NEW.tenant_id AND a.id = about;
  IF erased THEN
    RAISE EXCEPTION 'Nothing more is written about an erased applicant.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION grants.keep_reference_erased() FROM PUBLIC;

CREATE TABLE grants.named_referee (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200)
    CONSTRAINT named_referee_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  email text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 320),
  -- How they know the applicant, in the applicant's words.
  capacity text NOT NULL CHECK (char_length(capacity) BETWEEN 1 AND 200)
    CONSTRAINT named_referee_capacity_text CHECK (capacity !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- The applicant wants to be told before anyone writes to them.
  ask_first boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, application_id) REFERENCES grants.application (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX named_referee_created_by ON grants.named_referee (tenant_id, created_by);
CREATE UNIQUE INDEX named_referee_one_each
  ON grants.named_referee (tenant_id, application_id, lower(email));
SELECT app.enable_tenant_rls('grants.named_referee');
SELECT app.deny_command('grants.named_referee', 'UPDATE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.named_referee
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON grants.named_referee
  FOR EACH ROW EXECUTE FUNCTION grants.keep_reference_erased();
GRANT SELECT, DELETE,
      INSERT (tenant_id, application_id, name, email, capacity, ask_first, created_by)
   ON grants.named_referee TO app_api;
-- The applicant gave these, so the file made for them holds them.
GRANT SELECT, DELETE ON grants.named_referee TO app_worker;

CREATE TABLE grants.reference (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200)
    CONSTRAINT reference_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  email text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 320),
  -- How they know the applicant, in the words of whoever asked.
  capacity text NOT NULL DEFAULT '' CHECK (char_length(capacity) <= 200)
    CONSTRAINT reference_capacity_text CHECK (capacity !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  status text NOT NULL DEFAULT 'asked' CHECK (status IN ('asked', 'given', 'declined')),
  token_hash bytea UNIQUE CHECK (octet_length(token_hash) = 32),
  -- When they were last sent a link, how many they have been sent, and when it stops.
  asked_at timestamptz NOT NULL DEFAULT now(),
  asks smallint NOT NULL DEFAULT 1 CHECK (asks BETWEEN 1 AND 5),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '21 days',
  answered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- The last member to change it: the referee has no account to name.
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT reference_waiting CHECK (
    (status = 'asked') = (token_hash IS NOT NULL) AND (status = 'asked') = (answered_at IS NULL)),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, application_id) REFERENCES grants.application (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX reference_created_by ON grants.reference (tenant_id, created_by);
CREATE INDEX reference_updated_by ON grants.reference (tenant_id, updated_by);
-- Nobody is asked twice about the same application.
CREATE UNIQUE INDEX reference_one_each ON grants.reference (tenant_id, application_id, lower(email));
SELECT app.enable_tenant_rls('grants.reference');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.reference
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON grants.reference
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON grants.reference
  FOR EACH ROW EXECUTE FUNCTION grants.keep_reference_erased();

CREATE FUNCTION grants.keep_reference()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.status <> 'asked' THEN
    RAISE EXCEPTION 'A reference never changes once it is answered.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION grants.keep_reference() FROM PUBLIC;
CREATE TRIGGER keep_reference BEFORE UPDATE ON grants.reference
  FOR EACH ROW EXECUTE FUNCTION grants.keep_reference();

GRANT SELECT, DELETE,
      INSERT (tenant_id, application_id, name, email, capacity, token_hash, created_by, updated_by),
      UPDATE (status, token_hash, asked_at, asks, expires_at, answered_at, updated_by)
   ON grants.reference TO app_api;
GRANT SELECT (tenant_id, id, application_id), DELETE ON grants.reference TO app_worker;

-- Each question as it was asked, and what they wrote. A change to the
-- organisation's questions changes nothing here.
CREATE TABLE grants.reference_answer (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_id uuid NOT NULL,
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 19),
  question text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 300),
  answer text NOT NULL DEFAULT '' CHECK (char_length(answer) <= 4000)
    CONSTRAINT reference_answer_text CHECK (answer !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT reference_answer_place UNIQUE (tenant_id, reference_id, position),
  FOREIGN KEY (tenant_id, reference_id) REFERENCES grants.reference (tenant_id, id)
    ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('grants.reference_answer');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.reference_answer
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON grants.reference_answer
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON grants.reference_answer
  FOR EACH ROW EXECUTE FUNCTION grants.keep_reference_erased();

CREATE FUNCTION grants.keep_reference_answer()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  -- A reference the caller cannot see is left to row-level security and the foreign key.
  IF EXISTS (SELECT FROM grants.reference AS r
              WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.reference_id
                AND r.status <> 'asked') THEN
    RAISE EXCEPTION 'A reference never changes once it is answered.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION grants.keep_reference_answer() FROM PUBLIC;
CREATE TRIGGER keep_reference_answer BEFORE INSERT OR UPDATE ON grants.reference_answer
  FOR EACH ROW EXECUTE FUNCTION grants.keep_reference_answer();
GRANT SELECT, DELETE,
      INSERT (tenant_id, reference_id, position, question),
      UPDATE (answer)
   ON grants.reference_answer TO app_api;
GRANT SELECT (tenant_id, id, reference_id), DELETE ON grants.reference_answer TO app_worker;
