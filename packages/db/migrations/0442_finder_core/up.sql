-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0442, up: Bid Manager's settings, funders, funds and answers
-- (issue 366, ADR 0087), for an organisation that applies for grants. Lists
-- and caps copy the contracts in modules/finder/src/contracts;
-- test/finder/contracts.test.ts reads them back. Bids come in the next one.
--
-- Every table is a tenant table under app.enable_tenant_rls(). A funder here
-- is one the organisation might ask, by its own name for it, and not an
-- organisation in the shared record. Somebody at a funder is a person in the
-- shared record, so their name has one home, and subject access, a merge and
-- erasure find them.

CREATE SCHEMA finder AUTHORIZATION migrator;
GRANT USAGE ON SCHEMA finder TO app_api, app_worker, app_warehouse;

-- How the organisation works with bids: one row for the workspace. It says
-- which bids somebody must sign off before they are sent, how many days
-- before a date it counts as close, and which causes and places to look for
-- in open grants data.
CREATE TABLE finder.setting (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sign_off text NOT NULL DEFAULT 'always' CHECK (sign_off IN ('always', 'over', 'never')),
  sign_off_over_minor bigint CHECK (sign_off_over_minor BETWEEN 0 AND 9007199254740991),
  closing_days smallint NOT NULL DEFAULT 28 CHECK (closing_days BETWEEN 1 AND 180),
  report_days smallint NOT NULL DEFAULT 28 CHECK (report_days BETWEEN 1 AND 180),
  looking_for text[] NOT NULL DEFAULT '{}'
    CONSTRAINT setting_looking_for_size CHECK (cardinality(looking_for) <= 30),
  looking_in text[] NOT NULL DEFAULT '{}'
    CONSTRAINT setting_looking_in_size CHECK (cardinality(looking_in) <= 20),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id),
  CONSTRAINT setting_sign_off_over CHECK ((sign_off = 'over') = (sign_off_over_minor IS NOT NULL)),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('finder.setting');
CREATE TRIGGER set_created_at BEFORE INSERT ON finder.setting
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON finder.setting
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('finder.setting', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, sign_off, sign_off_over_minor, closing_days, report_days, looking_for,
              looking_in, created_by, updated_by),
      UPDATE (sign_off, sign_off_over_minor, closing_days, report_days, looking_for, looking_in,
              updated_by)
   ON finder.setting TO app_api;
GRANT SELECT ON finder.setting TO app_worker;

-- Where a bid can be, in the organisation's words. kind is what Fairfold
-- needs to know about it: being written, with the funder, or over in one of
-- three ways. A stage in use is archived, not deleted.
CREATE TABLE finder.stage (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60)
    CONSTRAINT stage_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  kind text NOT NULL CHECK (kind IN ('preparing', 'sent', 'won', 'lost', 'dropped')),
  position smallint NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 999),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX stage_name ON finder.stage (tenant_id, lower(name));
SELECT app.enable_tenant_rls('finder.stage');
CREATE TRIGGER set_created_at BEFORE INSERT ON finder.stage
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON finder.stage
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('finder.stage', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, name, kind, position, created_by, updated_by),
      UPDATE (name, kind, position, archived_at, updated_by)
   ON finder.stage TO app_api;
GRANT SELECT ON finder.stage TO app_worker;

-- The organisation's own lists: what its answers are about, why a bid was
-- won or lost, and the headings of a budget.
CREATE TABLE finder.choice (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  list text NOT NULL CHECK (list IN ('answer_topic', 'result_reason', 'budget_heading')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80)
    CONSTRAINT choice_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  position smallint NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 999),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, list),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX choice_name ON finder.choice (tenant_id, list, lower(name));
SELECT app.enable_tenant_rls('finder.choice');
CREATE TRIGGER set_created_at BEFORE INSERT ON finder.choice
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON finder.choice
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('finder.choice', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, list, name, position, created_by, updated_by),
      UPDATE (name, position, archived_at, updated_by)
   ON finder.choice TO app_api;
GRANT SELECT ON finder.choice TO app_worker;

-- A question the organisation asks itself about a fund before it spends time
-- on a bid. weight is how much it counts; must marks one where a no means
-- the fund is not for them.
CREATE TABLE finder.fit_question (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 200)
    CONSTRAINT fit_question_question_text CHECK (question !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  guidance text CHECK (char_length(guidance) BETWEEN 1 AND 500)
    CONSTRAINT fit_question_guidance_text CHECK (guidance !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  weight smallint NOT NULL DEFAULT 1 CHECK (weight BETWEEN 1 AND 3),
  must boolean NOT NULL DEFAULT false,
  position smallint NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 999),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('finder.fit_question');
CREATE TRIGGER set_created_at BEFORE INSERT ON finder.fit_question
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON finder.fit_question
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('finder.fit_question', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, question, guidance, weight, must, position, created_by, updated_by),
      UPDATE (question, guidance, weight, must, position, archived_at, updated_by)
   ON finder.fit_question TO app_api;
GRANT SELECT ON finder.fit_question TO app_worker;

-- A funder the organisation might ask. open_funder_id names the same funder
-- in the Funding Map's open data, which the API checks; no key crosses the
-- two schemas, and that funder's id is worked out from its public reference.
CREATE TABLE finder.funder (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200)
    CONSTRAINT funder_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  website text CHECK (char_length(website) BETWEEN 1 AND 300)
    CONSTRAINT funder_website_text CHECK (website !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  about text CHECK (char_length(about) BETWEEN 1 AND 4000)
    CONSTRAINT funder_about_text CHECK (about !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  open_funder_id uuid,
  owner_id uuid,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, open_funder_id),
  FOREIGN KEY (tenant_id, owner_id) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX funder_name ON finder.funder (tenant_id, lower(name));
CREATE INDEX funder_owner ON finder.funder (tenant_id, owner_id) WHERE owner_id IS NOT NULL;
SELECT app.enable_tenant_rls('finder.funder');
CREATE TRIGGER set_created_at BEFORE INSERT ON finder.funder
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON finder.funder
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('finder.funder', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, name, website, about, open_funder_id, owner_id, created_by, updated_by),
      UPDATE (name, website, about, open_funder_id, owner_id, archived_at, updated_by)
   ON finder.funder TO app_api;
GRANT SELECT ON finder.funder TO app_worker;

-- Somebody the organisation talks to at a funder. role is its own word.
CREATE TABLE finder.funder_contact (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  funder_id uuid NOT NULL,
  person_id uuid NOT NULL,
  role text NOT NULL CHECK (char_length(role) BETWEEN 1 AND 100)
    CONSTRAINT funder_contact_role_text CHECK (role !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  is_main boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, funder_id, person_id),
  FOREIGN KEY (tenant_id, funder_id) REFERENCES finder.funder (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX funder_contact_main ON finder.funder_contact (tenant_id, funder_id) WHERE is_main;
CREATE INDEX funder_contact_person ON finder.funder_contact (tenant_id, person_id);
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id ON finder.funder_contact
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
SELECT app.enable_tenant_rls('finder.funder_contact');
CREATE TRIGGER set_created_at BEFORE INSERT ON finder.funder_contact
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON finder.funder_contact
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, DELETE,
      INSERT (tenant_id, funder_id, person_id, role, is_main, created_by, updated_by),
      UPDATE (person_id, role, is_main, updated_by)
   ON finder.funder_contact TO app_api;
GRANT SELECT, DELETE ON finder.funder_contact TO app_worker;

-- Something a funder runs that takes applications, and when. One with no
-- closing date takes them all year.
CREATE TABLE finder.fund (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  funder_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200)
    CONSTRAINT fund_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  about text CHECK (char_length(about) BETWEEN 1 AND 4000)
    CONSTRAINT fund_about_text CHECK (about !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  link text CHECK (char_length(link) BETWEEN 1 AND 500)
    CONSTRAINT fund_link_text CHECK (link !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  smallest_minor bigint CHECK (smallest_minor BETWEEN 0 AND 9007199254740991),
  largest_minor bigint CHECK (largest_minor BETWEEN 0 AND 9007199254740991),
  opens_on date,
  closes_on date,
  decision_on date,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT fund_amounts CHECK (largest_minor >= smallest_minor),
  CONSTRAINT fund_dates CHECK (closes_on >= opens_on),
  CONSTRAINT fund_decision CHECK (decision_on >= closes_on),
  UNIQUE (tenant_id, id, funder_id),
  FOREIGN KEY (tenant_id, funder_id) REFERENCES finder.funder (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX fund_name ON finder.fund (tenant_id, funder_id, lower(name));
CREATE INDEX fund_closing ON finder.fund (tenant_id, closes_on) WHERE archived_at IS NULL;
SELECT app.enable_tenant_rls('finder.fund');
CREATE TRIGGER set_created_at BEFORE INSERT ON finder.fund
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON finder.fund
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('finder.fund', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, funder_id, name, about, link, currency, smallest_minor, largest_minor,
              opens_on, closes_on, decision_on, created_by, updated_by),
      UPDATE (name, about, link, currency, smallest_minor, largest_minor, opens_on, closes_on,
              decision_on, archived_at, updated_by)
   ON finder.fund TO app_api;
GRANT SELECT ON finder.fund TO app_worker;

-- A fit check: the questions as they read that day, what was answered, and
-- what somebody decided to do. score is what share of the weight said yes,
-- a partly counting half, and it decides nothing. A check is never changed;
-- doing it again adds another.
CREATE TABLE finder.fit_check (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fund_id uuid NOT NULL,
  answers jsonb NOT NULL
    CONSTRAINT fit_check_answers_list CHECK (jsonb_typeof(answers) = 'array'
      AND jsonb_array_length(answers) BETWEEN 1 AND 40),
  score smallint CHECK (score BETWEEN 0 AND 100),
  ruled_out boolean NOT NULL,
  decision text NOT NULL CHECK (decision IN ('bid', 'wait', 'leave')),
  note text CHECK (char_length(note) BETWEEN 1 AND 2000)
    CONSTRAINT fit_check_note_text CHECK (note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, fund_id) REFERENCES finder.fund (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX fit_check_fund ON finder.fit_check (tenant_id, fund_id, created_at DESC);
SELECT app.enable_tenant_rls('finder.fit_check');
CREATE TRIGGER set_created_at BEFORE INSERT ON finder.fit_check
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
SELECT app.deny_command('finder.fit_check', 'UPDATE');
SELECT app.deny_command('finder.fit_check', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, fund_id, answers, score, ruled_out, decision, note, created_by)
   ON finder.fit_check TO app_api;
GRANT SELECT ON finder.fit_check TO app_worker;

-- An answer the organisation keeps to use again. What it says is in its
-- versions: a newer one sits beside the old, so a bid can say which it used.
CREATE TABLE finder.answer (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200)
    CONSTRAINT answer_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  topic_id uuid,
  topic_list text NOT NULL DEFAULT 'answer_topic' CHECK (topic_list = 'answer_topic'),
  review_on date,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, topic_id, topic_list) REFERENCES finder.choice (tenant_id, id, list)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX answer_title ON finder.answer (tenant_id, lower(title));
CREATE INDEX answer_topic ON finder.answer (tenant_id, topic_id);
SELECT app.enable_tenant_rls('finder.answer');
CREATE TRIGGER set_created_at BEFORE INSERT ON finder.answer
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON finder.answer
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('finder.answer', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, title, topic_id, review_on, created_by, updated_by),
      UPDATE (title, topic_id, review_on, archived_at, updated_by)
   ON finder.answer TO app_api;
GRANT SELECT ON finder.answer TO app_worker;

CREATE TABLE finder.answer_version (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  answer_id uuid NOT NULL,
  number smallint NOT NULL CHECK (number BETWEEN 1 AND 999),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 20000)
    CONSTRAINT answer_version_body_text CHECK (body !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, answer_id, number),
  FOREIGN KEY (tenant_id, answer_id) REFERENCES finder.answer (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('finder.answer_version');
CREATE TRIGGER set_created_at BEFORE INSERT ON finder.answer_version
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
SELECT app.deny_command('finder.answer_version', 'UPDATE');
SELECT app.deny_command('finder.answer_version', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, answer_id, number, body, created_by)
   ON finder.answer_version TO app_api;
GRANT SELECT ON finder.answer_version TO app_worker;
