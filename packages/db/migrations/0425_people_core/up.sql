-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0425, up: the people schema (ADR 0016, ADR 0077), the
-- Recruitment tool's own: how an organisation recruits, its vacancies, who
-- sits on each one's panel, and what they score and ask.
--
-- Everything named here is the organisation's own: its stages from sent to
-- hired, its kinds of contract, where people hear of a job, why someone was
-- not taken further, what it checks before someone starts, and the words on
-- its scale. A stage has one of six fixed kinds, which is all the code reads.
--
-- A vacancy keeps its own copy of the scale and of how many must score, so
-- changing the settings never changes what a score meant.

CREATE SCHEMA people AUTHORIZATION migrator;
REVOKE ALL ON SCHEMA people FROM PUBLIC;
GRANT USAGE ON SCHEMA people TO app_api, app_worker;

-- One row for a tenant that has set the tool up.
CREATE TABLE people.setting (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  intro text NOT NULL DEFAULT '' CHECK (char_length(intro) <= 2000)
    CONSTRAINT setting_intro_text CHECK (intro = '' OR intro !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- Whether a vacancy is approved by someone else before it is advertised.
  needs_approval boolean NOT NULL DEFAULT true,
  -- Whether a new vacancy hides who candidates are from its panel while they shortlist.
  blind boolean NOT NULL DEFAULT true,
  scorers_needed integer NOT NULL DEFAULT 2 CHECK (scorers_needed BETWEEN 1 AND 10),
  -- What each score means, from 0 up.
  score_words text[] NOT NULL
    CONSTRAINT setting_score_words CHECK (cardinality(score_words) BETWEEN 2 AND 11 AND array_position(score_words, NULL) IS NULL),
  -- How long after their application ends an unsuccessful candidate's record is kept.
  keep_months integer NOT NULL DEFAULT 6 CHECK (keep_months BETWEEN 1 AND 36),
  -- The same for someone who was hired, whose own staff record is kept elsewhere.
  keep_hired_months integer NOT NULL DEFAULT 12 CHECK (keep_hired_months BETWEEN 1 AND 84),
  -- Whether candidates are emailed that there is news of their application.
  emails_candidates boolean NOT NULL DEFAULT true,
  -- The equality monitoring questions asked, out of the platform's set (ADR 0032).
  monitoring_questions text[] NOT NULL DEFAULT '{}'
    CONSTRAINT setting_monitoring_questions CHECK (
      cardinality(monitoring_questions) <= 20
      AND array_position(monitoring_questions, NULL) IS NULL),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id)
);
CREATE INDEX setting_created_by ON people.setting (tenant_id, created_by);
CREATE INDEX setting_updated_by ON people.setting (tenant_id, updated_by);
SELECT app.enable_tenant_rls('people.setting');
CREATE TRIGGER set_created_at BEFORE INSERT ON people.setting
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON people.setting
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('people.setting', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, intro, needs_approval, blind, scorers_needed, score_words, keep_months,
              keep_hired_months, emails_candidates, monitoring_questions, created_by,
              updated_by),
      UPDATE (intro, needs_approval, blind, scorers_needed, score_words, keep_months,
              keep_hired_months, emails_candidates, monitoring_questions, updated_by)
   ON people.setting TO app_api;
GRANT SELECT ON people.setting TO app_worker;

-- The steps of an application. While someone is at a 'sift' stage the panel
-- shortlists them; an 'interview' stage has slots to fill.
CREATE TABLE people.stage (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60)
    CONSTRAINT stage_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  kind text NOT NULL CHECK (
    kind IN ('sift', 'interview', 'offer', 'hired', 'unsuccessful', 'withdrawn')),
  position integer NOT NULL CHECK (position BETWEEN 0 AND 100),
  -- What the candidate is told on the portal.
  portal_words text NOT NULL DEFAULT '' CHECK (char_length(portal_words) <= 300)
    CONSTRAINT stage_portal_words_text CHECK (portal_words = '' OR portal_words !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX stage_created_by ON people.stage (tenant_id, created_by);
CREATE INDEX stage_updated_by ON people.stage (tenant_id, updated_by);
SELECT app.enable_tenant_rls('people.stage');
CREATE TRIGGER set_created_at BEFORE INSERT ON people.stage
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON people.stage
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE UNIQUE INDEX stage_name ON people.stage (tenant_id, lower(name))
  WHERE archived_at IS NULL;
GRANT SELECT, DELETE,
      INSERT (tenant_id, name, kind, position, portal_words, created_by, updated_by),
      UPDATE (name, kind, position, portal_words, archived_at, updated_by)
   ON people.stage TO app_api;
GRANT SELECT ON people.stage TO app_worker;

-- The organisation's own lists.
CREATE TABLE people.list_item (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  list text NOT NULL CHECK (list IN ('contract', 'heard', 'reason', 'offer_check', 'document')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100)
    CONSTRAINT list_item_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  position integer NOT NULL CHECK (position BETWEEN 0 AND 100),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX list_item_created_by ON people.list_item (tenant_id, created_by);
CREATE INDEX list_item_updated_by ON people.list_item (tenant_id, updated_by);
SELECT app.enable_tenant_rls('people.list_item');
CREATE TRIGGER set_created_at BEFORE INSERT ON people.list_item
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON people.list_item
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE UNIQUE INDEX list_item_name ON people.list_item (tenant_id, list, lower(name))
  WHERE archived_at IS NULL;
GRANT SELECT, DELETE,
      INSERT (tenant_id, list, name, position, created_by, updated_by),
      UPDATE (name, position, archived_at, updated_by)
   ON people.list_item TO app_api;
GRANT SELECT ON people.list_item TO app_worker;

-- A job to fill, from asking to recruit to the day it closes. An open one is
-- on the portal for anyone to read until its closing time. hidden_fields are
-- the form's questions the panel is not shown while it shortlists; once
-- shortlisting is finished, sift_finished_at says when it was.
CREATE TABLE people.vacancy (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120)
    CONSTRAINT vacancy_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  reference text NOT NULL DEFAULT '' CHECK (char_length(reference) <= 40)
    CONSTRAINT vacancy_reference_text CHECK (reference = '' OR reference !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  summary text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 300)
    CONSTRAINT vacancy_summary_text CHECK (summary = '' OR summary !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 8000)
    CONSTRAINT vacancy_description_text CHECK (description = '' OR description !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  place text NOT NULL DEFAULT '' CHECK (char_length(place) <= 200)
    CONSTRAINT vacancy_place_text CHECK (place = '' OR place !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  hours text NOT NULL DEFAULT '' CHECK (char_length(hours) <= 200)
    CONSTRAINT vacancy_hours_text CHECK (hours = '' OR hours !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  contract_id uuid,
  salary_from_minor bigint CHECK (salary_from_minor BETWEEN 0 AND 100000000000),
  salary_to_minor bigint CHECK (salary_to_minor BETWEEN 0 AND 100000000000),
  currency text CHECK (currency ~ '^[A-Z]{3}$'),
  salary_per text NOT NULL DEFAULT 'year' CHECK (salary_per IN ('year', 'month', 'day', 'hour')),
  salary_note text NOT NULL DEFAULT '' CHECK (char_length(salary_note) <= 200)
    CONSTRAINT vacancy_salary_note_text CHECK (salary_note = '' OR salary_note !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  posts integer NOT NULL DEFAULT 1 CHECK (posts BETWEEN 1 AND 500),
  -- Why the post is needed, for whoever approves it. Never published.
  business_case text NOT NULL DEFAULT '' CHECK (char_length(business_case) <= 2000)
    CONSTRAINT vacancy_business_case_text CHECK (business_case = '' OR business_case !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  closes_at timestamptz,
  -- The form candidates answer, or null to send a message.
  form_id uuid,
  hidden_fields text[] NOT NULL DEFAULT '{}'
    CONSTRAINT vacancy_hidden_fields CHECK (
      cardinality(hidden_fields) <= 200 AND array_position(hidden_fields, NULL) IS NULL),
  blind boolean NOT NULL,
  scorers_needed integer NOT NULL CHECK (scorers_needed BETWEEN 1 AND 10),
  score_words text[] NOT NULL
    CONSTRAINT vacancy_score_words CHECK (cardinality(score_words) BETWEEN 2 AND 11 AND array_position(score_words, NULL) IS NULL),
  -- The member who runs it.
  lead_membership_id uuid,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'asked', 'approved', 'open', 'closed', 'cancelled')),
  approval_request_id uuid,
  definition_key text NOT NULL DEFAULT 'people.vacancy'
    CONSTRAINT vacancy_approval_key CHECK (definition_key = 'people.vacancy'),
  step_id text NOT NULL DEFAULT 'approve_vacancy'
    CONSTRAINT vacancy_approval_step CHECK (step_id = 'approve_vacancy'),
  opened_at timestamptz,
  closed_at timestamptz,
  sift_finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT vacancy_salary CHECK (
    (salary_from_minor IS NULL AND salary_to_minor IS NULL) = (currency IS NULL)
    AND (salary_from_minor IS NULL OR salary_to_minor IS NULL
         OR salary_to_minor >= salary_from_minor)),
  CONSTRAINT vacancy_opened CHECK (status <> 'open' OR (opened_at IS NOT NULL AND summary <> '')),
  CONSTRAINT vacancy_closed CHECK (
    (closed_at IS NOT NULL) = (status IN ('closed', 'cancelled'))),
  CONSTRAINT vacancy_asked CHECK (status <> 'asked' OR approval_request_id IS NOT NULL),
  FOREIGN KEY (tenant_id, contract_id) REFERENCES people.list_item (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, form_id) REFERENCES forms.form (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, lead_membership_id) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  UNIQUE (tenant_id, approval_request_id),
  FOREIGN KEY (tenant_id, approval_request_id, definition_key, step_id)
    REFERENCES app.approval_request (tenant_id, id, definition_key, step_id) ON DELETE RESTRICT
);
CREATE INDEX vacancy_created_by ON people.vacancy (tenant_id, created_by);
CREATE INDEX vacancy_updated_by ON people.vacancy (tenant_id, updated_by);
SELECT app.enable_tenant_rls('people.vacancy');
CREATE TRIGGER set_created_at BEFORE INSERT ON people.vacancy
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON people.vacancy
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX vacancy_status ON people.vacancy (tenant_id, status, closes_at);
CREATE INDEX vacancy_contract ON people.vacancy (tenant_id, contract_id)
  WHERE contract_id IS NOT NULL;
CREATE INDEX vacancy_form ON people.vacancy (tenant_id, form_id) WHERE form_id IS NOT NULL;
CREATE INDEX vacancy_lead ON people.vacancy (tenant_id, lead_membership_id)
  WHERE lead_membership_id IS NOT NULL;
GRANT SELECT, DELETE,
      INSERT (tenant_id, title, reference, summary, description, place, hours, contract_id,
              salary_from_minor, salary_to_minor, currency, salary_per, salary_note,
              posts, business_case, closes_at, form_id, hidden_fields, blind,
              scorers_needed, score_words, lead_membership_id, status, created_by,
              updated_by),
      UPDATE (title, reference, summary, description, place, hours, contract_id, salary_from_minor,
              salary_to_minor, currency, salary_per, salary_note, posts, business_case,
              closes_at, form_id, hidden_fields, blind, scorers_needed,
              lead_membership_id, status, approval_request_id, opened_at, closed_at,
              sift_finished_at, updated_by)
   ON people.vacancy TO app_api;
GRANT SELECT ON people.vacancy TO app_worker;

-- Who scores candidates for a vacancy. Someone who has scored stays on it.
CREATE TABLE people.panel_member (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vacancy_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  sifts boolean NOT NULL DEFAULT true,
  interviews boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, vacancy_id, membership_id),
  CONSTRAINT panel_member_does CHECK (sifts OR interviews),
  FOREIGN KEY (tenant_id, vacancy_id) REFERENCES people.vacancy (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX panel_member_created_by ON people.panel_member (tenant_id, created_by);
CREATE INDEX panel_member_updated_by ON people.panel_member (tenant_id, updated_by);
SELECT app.enable_tenant_rls('people.panel_member');
CREATE TRIGGER set_created_at BEFORE INSERT ON people.panel_member
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON people.panel_member
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX panel_member_membership ON people.panel_member (tenant_id, membership_id);
GRANT SELECT, DELETE,
      INSERT (tenant_id, vacancy_id, membership_id, sifts, interviews, created_by, updated_by),
      UPDATE (sifts, interviews, updated_by)
   ON people.panel_member TO app_api;
GRANT SELECT ON people.panel_member TO app_worker;

-- What candidates are scored on. A weight multiplies a score where the
-- organisation wants one criterion to count for more.
CREATE TABLE people.criterion (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vacancy_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200)
    CONSTRAINT criterion_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  guidance text NOT NULL DEFAULT '' CHECK (char_length(guidance) <= 1000)
    CONSTRAINT criterion_guidance_text CHECK (guidance = '' OR guidance !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  essential boolean NOT NULL DEFAULT true,
  at_sift boolean NOT NULL DEFAULT true,
  at_interview boolean NOT NULL DEFAULT true,
  weight integer NOT NULL DEFAULT 1 CHECK (weight BETWEEN 1 AND 5),
  position integer NOT NULL CHECK (position BETWEEN 0 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT criterion_used CHECK (at_sift OR at_interview),
  FOREIGN KEY (tenant_id, vacancy_id) REFERENCES people.vacancy (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX criterion_created_by ON people.criterion (tenant_id, created_by);
CREATE INDEX criterion_updated_by ON people.criterion (tenant_id, updated_by);
SELECT app.enable_tenant_rls('people.criterion');
CREATE TRIGGER set_created_at BEFORE INSERT ON people.criterion
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON people.criterion
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX criterion_vacancy ON people.criterion (tenant_id, vacancy_id, position);
GRANT SELECT, DELETE,
      INSERT (tenant_id, vacancy_id, name, guidance, essential, at_sift, at_interview, weight,
              position, created_by, updated_by),
      UPDATE (name, guidance, essential, at_sift, at_interview, weight, position, updated_by)
   ON people.criterion TO app_api;
GRANT SELECT ON people.criterion TO app_worker;

-- The files a candidate is asked for, such as a CV.
CREATE TABLE people.wanted_document (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vacancy_id uuid NOT NULL,
  item_id uuid NOT NULL,
  required boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, vacancy_id, item_id),
  FOREIGN KEY (tenant_id, vacancy_id) REFERENCES people.vacancy (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, item_id) REFERENCES people.list_item (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX wanted_document_created_by ON people.wanted_document (tenant_id, created_by);
SELECT app.enable_tenant_rls('people.wanted_document');
CREATE TRIGGER set_created_at BEFORE INSERT ON people.wanted_document
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE INDEX wanted_document_item ON people.wanted_document (tenant_id, item_id);
GRANT SELECT, DELETE,
      INSERT (tenant_id, vacancy_id, item_id, required, created_by),
      UPDATE (required)
   ON people.wanted_document TO app_api;
GRANT SELECT ON people.wanted_document TO app_worker;

-- What every candidate is asked at interview, and what to listen for.
CREATE TABLE people.question (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vacancy_id uuid NOT NULL,
  criterion_id uuid,
  words text NOT NULL CHECK (char_length(words) BETWEEN 1 AND 500)
    CONSTRAINT question_words_text CHECK (words !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  listen_for text NOT NULL DEFAULT '' CHECK (char_length(listen_for) <= 1000)
    CONSTRAINT question_listen_for_text CHECK (listen_for = '' OR listen_for !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  position integer NOT NULL CHECK (position BETWEEN 0 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, vacancy_id) REFERENCES people.vacancy (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, criterion_id) REFERENCES people.criterion (tenant_id, id)
    ON DELETE SET NULL (criterion_id)
);
CREATE INDEX question_created_by ON people.question (tenant_id, created_by);
CREATE INDEX question_updated_by ON people.question (tenant_id, updated_by);
SELECT app.enable_tenant_rls('people.question');
CREATE TRIGGER set_created_at BEFORE INSERT ON people.question
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON people.question
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX question_vacancy ON people.question (tenant_id, vacancy_id, position);
CREATE INDEX question_criterion ON people.question (tenant_id, criterion_id)
  WHERE criterion_id IS NOT NULL;
GRANT SELECT, DELETE,
      INSERT (tenant_id, vacancy_id, criterion_id, words, listen_for, position, created_by, updated_by),
      UPDATE (criterion_id, words, listen_for, position, updated_by)
   ON people.question TO app_api;
GRANT SELECT ON people.question TO app_worker;
