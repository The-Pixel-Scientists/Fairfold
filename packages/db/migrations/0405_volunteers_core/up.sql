-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0405, up: the volunteers schema (ADR 0016, ADR 0076): the
-- organisation's own set-up, the roles it offers, the people who volunteer
-- and where each stands in each role, and the references, checks and
-- training it has seen.
--
-- Everything named here is the organisation's own: its stages from first
-- contact to active and after, what it asks people for, and its lists of
-- expense kinds, reasons for leaving and ways of saying thank you. A stage
-- has one of four fixed kinds, which is all the code reads.
--
-- volunteers.volunteer ties one person in the shared record to volunteering.
-- It holds no name or address: party does. Every other row about a person
-- names their volunteer row, so subject access, erasure and a merge all
-- reach them one way.
--
-- A check on a person, such as a criminal record check, is recorded as seen:
-- its kind, its level, the day and who saw it. The certificate and what it
-- says are never stored (ADR 0041), and there is no column to put them in.
--
-- Every table is a tenant table under app.enable_tenant_rls(), with column
-- grants. Free text about a person is cleared when the person is erased, by
-- the worker, and volunteers.keep_erased() lets nothing else change then.

CREATE SCHEMA volunteers AUTHORIZATION migrator;
REVOKE ALL ON SCHEMA volunteers FROM PUBLIC;
GRANT USAGE ON SCHEMA volunteers TO app_api, app_worker;

-- One row for a tenant that has set the tool up.
CREATE TABLE volunteers.setting (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  intro text NOT NULL DEFAULT '' CHECK (char_length(intro) <= 2000)
    CONSTRAINT setting_intro_text CHECK (intro = '' OR intro !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  hours_need_confirming boolean NOT NULL DEFAULT true,
  -- How long before a shift a volunteer may still give up their place on the portal.
  cancel_notice_hours integer NOT NULL DEFAULT 24 CHECK (cancel_notice_hours BETWEEN 0 AND 336),
  -- How many days before something lapses people are reminded.
  remind_days integer NOT NULL DEFAULT 30 CHECK (remind_days BETWEEN 1 AND 180),
  takes_expenses boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id)
);
CREATE INDEX setting_created_by ON volunteers.setting (tenant_id, created_by);
CREATE INDEX setting_updated_by ON volunteers.setting (tenant_id, updated_by);
SELECT app.enable_tenant_rls('volunteers.setting');
CREATE TRIGGER set_created_at BEFORE INSERT ON volunteers.setting
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON volunteers.setting
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('volunteers.setting', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, intro, hours_need_confirming, cancel_notice_hours, remind_days,
              takes_expenses, created_by, updated_by),
      UPDATE (intro, hours_need_confirming, cancel_notice_hours, remind_days, takes_expenses,
              updated_by)
   ON volunteers.setting TO app_api;
GRANT SELECT ON volunteers.setting TO app_worker;

-- The steps of volunteering in a role. gate says what happens when someone
-- is moved in while something the role asks for is missing or has lapsed:
-- nothing, a warning the member answers, or a refusal.
CREATE TABLE volunteers.stage (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60)
    CONSTRAINT stage_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  kind text NOT NULL CHECK (kind IN ('applying', 'active', 'paused', 'ended')),
  position integer NOT NULL CHECK (position BETWEEN 0 AND 100),
  gate text NOT NULL DEFAULT 'none' CHECK (gate IN ('none', 'warn', 'block')),
  -- What the volunteer is told on the portal.
  portal_words text NOT NULL DEFAULT '' CHECK (char_length(portal_words) <= 200)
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
CREATE INDEX stage_created_by ON volunteers.stage (tenant_id, created_by);
CREATE INDEX stage_updated_by ON volunteers.stage (tenant_id, updated_by);
SELECT app.enable_tenant_rls('volunteers.stage');
CREATE TRIGGER set_created_at BEFORE INSERT ON volunteers.stage
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON volunteers.stage
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE UNIQUE INDEX stage_name ON volunteers.stage (tenant_id, lower(name))
  WHERE archived_at IS NULL;
GRANT SELECT, DELETE,
      INSERT (tenant_id, name, kind, position, gate, portal_words, created_by, updated_by),
      UPDATE (name, kind, position, gate, portal_words, archived_at, updated_by)
   ON volunteers.stage TO app_api;
GRANT SELECT ON volunteers.stage TO app_worker;

-- What the organisation asks people for: a check seen, training done, a
-- reference taken up or an agreement signed.
CREATE TABLE volunteers.requirement (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100)
    CONSTRAINT requirement_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  kind text NOT NULL CHECK (kind IN ('check', 'training', 'reference', 'agreement')),
  guidance text NOT NULL DEFAULT '' CHECK (char_length(guidance) <= 1000)
    CONSTRAINT requirement_guidance_text CHECK (guidance = '' OR guidance !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  levels text[] NOT NULL DEFAULT '{}'
    CONSTRAINT requirement_levels CHECK (
      cardinality(levels) <= 10 AND array_position(levels, NULL) IS NULL),
  -- How many are needed, such as two references.
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 5),
  -- How long one stays good, or null for good.
  valid_months integer CHECK (valid_months BETWEEN 1 AND 240),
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
CREATE INDEX requirement_created_by ON volunteers.requirement (tenant_id, created_by);
CREATE INDEX requirement_updated_by ON volunteers.requirement (tenant_id, updated_by);
SELECT app.enable_tenant_rls('volunteers.requirement');
CREATE TRIGGER set_created_at BEFORE INSERT ON volunteers.requirement
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON volunteers.requirement
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE UNIQUE INDEX requirement_name ON volunteers.requirement (tenant_id, lower(name))
  WHERE archived_at IS NULL;
GRANT SELECT, DELETE,
      INSERT (tenant_id, name, kind, guidance, levels, quantity, valid_months, position,
              created_by, updated_by),
      UPDATE (name, kind, guidance, levels, quantity, valid_months, position, archived_at,
              updated_by)
   ON volunteers.requirement TO app_api;
GRANT SELECT ON volunteers.requirement TO app_worker;

-- The organisation's own lists. An expense kind may carry a rate, such as
-- 45p a mile, that a claim is worked out from.
CREATE TABLE volunteers.list_item (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  list text NOT NULL CHECK (list IN ('expense_kind', 'leaving_reason', 'thanks_kind')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60)
    CONSTRAINT list_item_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  unit text NOT NULL DEFAULT '' CHECK (char_length(unit) <= 20)
    CONSTRAINT list_item_unit_text CHECK (unit = '' OR unit !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  rate_minor bigint CHECK (rate_minor BETWEEN 1 AND 100000000000),
  currency text CHECK (currency ~ '^[A-Z]{3}$'),
  position integer NOT NULL CHECK (position BETWEEN 0 AND 100),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT list_item_rate CHECK (
    (rate_minor IS NULL) = (currency IS NULL)
    AND (rate_minor IS NULL OR (list = 'expense_kind' AND unit <> '')))
);
CREATE INDEX list_item_created_by ON volunteers.list_item (tenant_id, created_by);
CREATE INDEX list_item_updated_by ON volunteers.list_item (tenant_id, updated_by);
SELECT app.enable_tenant_rls('volunteers.list_item');
CREATE TRIGGER set_created_at BEFORE INSERT ON volunteers.list_item
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON volunteers.list_item
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE UNIQUE INDEX list_item_name ON volunteers.list_item (tenant_id, list, lower(name))
  WHERE archived_at IS NULL;
GRANT SELECT, DELETE,
      INSERT (tenant_id, list, name, unit, rate_minor, currency, position, created_by, updated_by),
      UPDATE (name, unit, rate_minor, currency, position, archived_at, updated_by)
   ON volunteers.list_item TO app_api;
GRANT SELECT ON volunteers.list_item TO app_worker;

-- A role people can volunteer in. An open one is on the portal for anyone
-- to read until its closing day.
CREATE TABLE volunteers.role (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120)
    CONSTRAINT role_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  summary text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 300)
    CONSTRAINT role_summary_text CHECK (summary = '' OR summary !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 5000)
    CONSTRAINT role_description_text CHECK (description = '' OR description !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  place text NOT NULL DEFAULT '' CHECK (char_length(place) <= 200)
    CONSTRAINT role_place_text CHECK (place = '' OR place !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  commitment text NOT NULL DEFAULT '' CHECK (char_length(commitment) <= 200)
    CONSTRAINT role_commitment_text CHECK (commitment = '' OR commitment !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'closed')),
  -- How many people the role needs, or null for no set number.
  places integer CHECK (places BETWEEN 1 AND 100000),
  closes_on date,
  application_form_id uuid,
  -- The member who looks after it.
  lead_id uuid,
  opened_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT role_open CHECK (status = 'draft' OR (opened_at IS NOT NULL AND summary <> '')),
  FOREIGN KEY (tenant_id, application_form_id) REFERENCES forms.form (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, lead_id) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX role_created_by ON volunteers.role (tenant_id, created_by);
CREATE INDEX role_updated_by ON volunteers.role (tenant_id, updated_by);
SELECT app.enable_tenant_rls('volunteers.role');
CREATE TRIGGER set_created_at BEFORE INSERT ON volunteers.role
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON volunteers.role
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX role_status ON volunteers.role (tenant_id, status, title);
CREATE INDEX role_application_form ON volunteers.role (tenant_id, application_form_id)
  WHERE application_form_id IS NOT NULL;
CREATE INDEX role_lead ON volunteers.role (tenant_id, lead_id) WHERE lead_id IS NOT NULL;
GRANT SELECT, DELETE,
      INSERT (tenant_id, title, summary, description, place, commitment, places, closes_on,
              application_form_id, lead_id, created_by, updated_by),
      UPDATE (title, summary, description, place, commitment, status, places, closes_on,
              application_form_id, lead_id, opened_at, updated_by)
   ON volunteers.role TO app_api;
GRANT SELECT ON volunteers.role TO app_worker;

-- What a role asks for, out of the organisation's requirements.
CREATE TABLE volunteers.role_requirement (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id uuid NOT NULL,
  requirement_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, role_id, requirement_id),
  FOREIGN KEY (tenant_id, role_id) REFERENCES volunteers.role (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, requirement_id) REFERENCES volunteers.requirement (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX role_requirement_requirement ON volunteers.role_requirement (tenant_id, requirement_id);
CREATE INDEX role_requirement_created_by ON volunteers.role_requirement (tenant_id, created_by);
SELECT app.enable_tenant_rls('volunteers.role_requirement');
SELECT app.deny_command('volunteers.role_requirement', 'UPDATE');
CREATE TRIGGER set_created_at BEFORE INSERT ON volunteers.role_requirement
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
GRANT SELECT, DELETE, INSERT (tenant_id, role_id, requirement_id, created_by)
   ON volunteers.role_requirement TO app_api;
GRANT SELECT ON volunteers.role_requirement TO app_worker;

-- A person who volunteers or has asked to. since_on is the day they first
-- got in touch; left_on the day they stopped volunteering altogether.
CREATE TABLE volunteers.volunteer (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id uuid NOT NULL,
  since_on date NOT NULL,
  left_on date,
  leaving_reason_id uuid,
  -- Staff's working note, such as when someone is free.
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000)
    CONSTRAINT volunteer_note_text CHECK (note = '' OR note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, person_id),
  CONSTRAINT volunteer_left CHECK (
    (left_on IS NULL OR left_on >= since_on)
    AND (leaving_reason_id IS NULL OR left_on IS NOT NULL)),
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, leaving_reason_id) REFERENCES volunteers.list_item (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX volunteer_created_by ON volunteers.volunteer (tenant_id, created_by);
CREATE INDEX volunteer_updated_by ON volunteers.volunteer (tenant_id, updated_by);
SELECT app.enable_tenant_rls('volunteers.volunteer');
CREATE TRIGGER set_created_at BEFORE INSERT ON volunteers.volunteer
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON volunteers.volunteer
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX volunteer_since ON volunteers.volunteer (tenant_id, since_on DESC, id);
CREATE INDEX volunteer_left_on ON volunteers.volunteer (tenant_id, left_on)
  WHERE left_on IS NOT NULL;
CREATE INDEX volunteer_leaving_reason ON volunteers.volunteer (tenant_id, leaving_reason_id)
  WHERE leaving_reason_id IS NOT NULL;
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id ON volunteers.volunteer
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');

-- Once a row's person is erased, no row about them is added, and one that is
-- there changes only to the erased values given as the first argument, as
-- governance.keep_erased() does. The row names its volunteer in the column
-- given as the second. Erasure also ends what was still open, so a third
-- argument may name the column that takes its day once. A volunteer the
-- caller cannot see is left to row-level security and the foreign key.
CREATE FUNCTION volunteers.keep_erased()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  erased CONSTANT jsonb := TG_ARGV[0]::jsonb;
  new_row CONSTANT jsonb := pg_catalog.to_jsonb(NEW) - 'updated_at';
  old_row CONSTANT jsonb := pg_catalog.to_jsonb(OLD) - 'updated_at';
  person uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NOT EXISTS (
       SELECT FROM pg_catalog.jsonb_each(new_row) AS n
        WHERE n.value IS DISTINCT FROM old_row -> n.key
          AND (NOT erased ? n.key OR n.value IS DISTINCT FROM erased -> n.key)
          AND NOT (TG_NARGS > 2 AND n.key = TG_ARGV[2] AND old_row -> n.key = 'null')) THEN
    RETURN NEW;
  END IF;
  SELECT v.person_id INTO person
    FROM volunteers.volunteer AS v
   WHERE v.tenant_id = NEW.tenant_id
     AND v.id = (COALESCE(old_row, new_row) ->> TG_ARGV[1])::uuid;
  IF person IS NOT NULL AND party.is_erased(NEW.tenant_id, person) THEN
    RAISE EXCEPTION 'An erased party''s data never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;

CREATE TRIGGER keep_erased BEFORE UPDATE ON volunteers.volunteer
  FOR EACH ROW EXECUTE FUNCTION volunteers.keep_erased('{"note": ""}', 'id', 'left_on');
-- A merge of two people's records moves everything the second one did to the
-- first, then removes the empty row. Nothing else can go: every row that
-- names a volunteer refuses their removal.
GRANT SELECT, DELETE,
      INSERT (tenant_id, person_id, since_on, note, created_by, updated_by),
      UPDATE (person_id, since_on, left_on, leaving_reason_id, note, updated_by)
   ON volunteers.volunteer TO app_api;
GRANT SELECT, UPDATE (note, left_on) ON volunteers.volunteer TO app_worker;

-- One person's volunteering in one role, from asking to join to the end.
-- They may have one open at a time in a role, and come back to it later.
CREATE TABLE volunteers.involvement (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  volunteer_id uuid NOT NULL,
  role_id uuid NOT NULL,
  stage_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('portal', 'staff')),
  -- The answers they sent with the role's form. Forms deletes them when
  -- their time is up, and the involvement stays.
  response_id uuid,
  -- Why they want to help, for a role with no form.
  message text NOT NULL DEFAULT '' CHECK (char_length(message) <= 2000)
    CONSTRAINT involvement_message_text CHECK (message = '' OR message !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- The day they first became active in the role, and the day it ended.
  started_on date,
  ended_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT involvement_days CHECK (ended_on IS NULL OR started_on IS NULL OR ended_on >= started_on),
  FOREIGN KEY (tenant_id, volunteer_id) REFERENCES volunteers.volunteer (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, role_id) REFERENCES volunteers.role (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, stage_id) REFERENCES volunteers.stage (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, response_id) REFERENCES forms.response (tenant_id, id)
    ON DELETE SET NULL (response_id)
);
CREATE INDEX involvement_created_by ON volunteers.involvement (tenant_id, created_by);
CREATE INDEX involvement_updated_by ON volunteers.involvement (tenant_id, updated_by);
SELECT app.enable_tenant_rls('volunteers.involvement');
CREATE TRIGGER set_created_at BEFORE INSERT ON volunteers.involvement
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON volunteers.involvement
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE UNIQUE INDEX involvement_one_open ON volunteers.involvement (tenant_id, volunteer_id, role_id)
  WHERE ended_on IS NULL;
CREATE INDEX involvement_role ON volunteers.involvement (tenant_id, role_id, stage_id);
CREATE INDEX involvement_stage ON volunteers.involvement (tenant_id, stage_id);
CREATE UNIQUE INDEX involvement_response ON volunteers.involvement (tenant_id, response_id)
  WHERE response_id IS NOT NULL;
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON volunteers.involvement
  FOR EACH ROW EXECUTE FUNCTION
    volunteers.keep_erased('{"message": "", "response_id": null}', 'volunteer_id', 'ended_on');
GRANT SELECT,
      INSERT (tenant_id, volunteer_id, role_id, stage_id, source, response_id, message, started_on,
              created_by, updated_by),
      UPDATE (volunteer_id, stage_id, started_on, ended_on, updated_by)
   ON volunteers.involvement TO app_api;
SELECT app.deny_command('volunteers.involvement', 'DELETE');
GRANT SELECT, UPDATE (message, ended_on) ON volunteers.involvement TO app_worker;

-- Each move from stage to stage: who made it, when, and how much of what the
-- role asks for was missing at the time.
CREATE TABLE volunteers.stage_move (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  involvement_id uuid NOT NULL,
  from_stage_id uuid,
  to_stage_id uuid NOT NULL,
  missing integer NOT NULL DEFAULT 0 CHECK (missing BETWEEN 0 AND 100),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000)
    CONSTRAINT stage_move_note_text CHECK (note = '' OR note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, involvement_id) REFERENCES volunteers.involvement (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, from_stage_id) REFERENCES volunteers.stage (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, to_stage_id) REFERENCES volunteers.stage (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX stage_move_involvement ON volunteers.stage_move (tenant_id, involvement_id, created_at);
CREATE INDEX stage_move_from ON volunteers.stage_move (tenant_id, from_stage_id)
  WHERE from_stage_id IS NOT NULL;
CREATE INDEX stage_move_to ON volunteers.stage_move (tenant_id, to_stage_id);
CREATE INDEX stage_move_created_by ON volunteers.stage_move (tenant_id, created_by);
SELECT app.enable_tenant_rls('volunteers.stage_move');
SELECT app.deny_command('volunteers.stage_move', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON volunteers.stage_move
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
-- A move is history: only its note is ever cleared, for erasure, and none is
-- added about someone who has been erased.
CREATE FUNCTION volunteers.keep_move()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  person uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.note <> ''
       OR pg_catalog.to_jsonb(NEW) - 'note' IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - 'note' THEN
      RAISE EXCEPTION 'A move between stages is kept as it was made.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    RETURN NEW;
  END IF;
  SELECT v.person_id INTO person
    FROM volunteers.involvement AS i
    JOIN volunteers.volunteer AS v ON v.tenant_id = i.tenant_id AND v.id = i.volunteer_id
   WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.involvement_id;
  IF person IS NOT NULL AND party.is_erased(NEW.tenant_id, person) THEN
    RAISE EXCEPTION 'An erased party''s data never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_move BEFORE INSERT OR UPDATE ON volunteers.stage_move
  FOR EACH ROW EXECUTE FUNCTION volunteers.keep_move();
GRANT SELECT,
      INSERT (tenant_id, involvement_id, from_stage_id, to_stage_id, missing, note, created_by)
   ON volunteers.stage_move TO app_api;
GRANT SELECT, UPDATE (note) ON volunteers.stage_move TO app_worker;

-- Something the organisation asked a person for: asked for, seen, or looked
-- at and not accepted. A renewal is a new row, so the history stays.
CREATE TABLE volunteers.evidence (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  volunteer_id uuid NOT NULL,
  requirement_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('asked', 'seen', 'not_accepted')),
  level text NOT NULL DEFAULT '' CHECK (char_length(level) <= 60)
    CONSTRAINT evidence_level_text CHECK (level = '' OR level !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- Which one it is, such as "Former manager" for a reference or the course's
  -- name. Never a certificate's number or what a check says.
  detail text NOT NULL DEFAULT '' CHECK (char_length(detail) <= 200)
    CONSTRAINT evidence_detail_text CHECK (detail = '' OR detail !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- The day it was seen, done or given, and the day it lapses.
  seen_on date,
  seen_by uuid,
  expires_on date,
  -- When members were told it lapses soon, and that it had lapsed.
  soon_told_at timestamptz,
  lapsed_told_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT evidence_seen CHECK (
    (status = 'asked') = (seen_on IS NULL) AND (seen_on IS NULL) = (seen_by IS NULL)
    AND (expires_on IS NULL OR (status = 'seen' AND expires_on > seen_on))),
  FOREIGN KEY (tenant_id, volunteer_id) REFERENCES volunteers.volunteer (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, requirement_id) REFERENCES volunteers.requirement (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, seen_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX evidence_created_by ON volunteers.evidence (tenant_id, created_by);
CREATE INDEX evidence_updated_by ON volunteers.evidence (tenant_id, updated_by);
SELECT app.enable_tenant_rls('volunteers.evidence');
CREATE TRIGGER set_created_at BEFORE INSERT ON volunteers.evidence
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON volunteers.evidence
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX evidence_volunteer ON volunteers.evidence (tenant_id, volunteer_id, requirement_id);
CREATE INDEX evidence_requirement ON volunteers.evidence (tenant_id, requirement_id);
CREATE INDEX evidence_expires ON volunteers.evidence (tenant_id, expires_on)
  WHERE expires_on IS NOT NULL;
CREATE INDEX evidence_seen_by ON volunteers.evidence (tenant_id, seen_by)
  WHERE seen_by IS NOT NULL;
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON volunteers.evidence
  FOR EACH ROW EXECUTE FUNCTION volunteers.keep_erased('{"detail": ""}', 'volunteer_id');
GRANT SELECT, DELETE,
      INSERT (tenant_id, volunteer_id, requirement_id, status, level, detail, seen_on, seen_by,
              expires_on, created_by, updated_by),
      UPDATE (volunteer_id, status, level, detail, seen_on, seen_by, expires_on,
              soon_told_at, lapsed_told_at, updated_by)
   ON volunteers.evidence TO app_api;
GRANT SELECT, UPDATE (detail, soon_told_at, lapsed_told_at) ON volunteers.evidence TO app_worker;

-- A thank-you: what for and how, and whether the volunteer sees it on the portal.
CREATE TABLE volunteers.thanks (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  volunteer_id uuid NOT NULL,
  kind_id uuid NOT NULL,
  given_on date NOT NULL,
  message text NOT NULL DEFAULT '' CHECK (char_length(message) <= 1000)
    CONSTRAINT thanks_message_text CHECK (message = '' OR message !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  shown boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, volunteer_id) REFERENCES volunteers.volunteer (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, kind_id) REFERENCES volunteers.list_item (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX thanks_created_by ON volunteers.thanks (tenant_id, created_by);
CREATE INDEX thanks_updated_by ON volunteers.thanks (tenant_id, updated_by);
SELECT app.enable_tenant_rls('volunteers.thanks');
CREATE TRIGGER set_created_at BEFORE INSERT ON volunteers.thanks
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON volunteers.thanks
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX thanks_volunteer ON volunteers.thanks (tenant_id, volunteer_id, given_on DESC);
CREATE INDEX thanks_kind ON volunteers.thanks (tenant_id, kind_id);
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON volunteers.thanks
  FOR EACH ROW EXECUTE FUNCTION volunteers.keep_erased('{"message": ""}', 'volunteer_id');
GRANT SELECT, DELETE,
      INSERT (tenant_id, volunteer_id, kind_id, given_on, message, shown, created_by, updated_by),
      UPDATE (volunteer_id)
   ON volunteers.thanks TO app_api;
GRANT SELECT, UPDATE (message) ON volunteers.thanks TO app_worker;
