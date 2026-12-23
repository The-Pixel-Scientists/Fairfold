-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0426, up: bids (issue 366, ADR 0087). A bid names its funder, and
-- the fund where there is one. Its state is its stage's kind, held to it by a
-- foreign key, so what a bid must say about itself follows from where it is:
-- one with the funder has the day it was sent, and one that is over has the
-- day it ended. What was asked, the questions and the budget change only
-- while a bid is being prepared.
--
-- A bid is signed off through the platform's approvals (ADR 0038).
-- finder.bid_approval links a request to its bid and keeps a copy of what was
-- put forward, so a change made afterwards shows, and needs signing off
-- again. Nothing here sends a bid: somebody sends it, and says so.

ALTER TABLE finder.stage ADD CONSTRAINT stage_kind_key UNIQUE (tenant_id, id, kind);

CREATE TABLE finder.bid (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200)
    CONSTRAINT bid_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  funder_id uuid NOT NULL,
  fund_id uuid,
  stage_id uuid NOT NULL,
  state text NOT NULL CHECK (state IN ('preparing', 'sent', 'won', 'lost', 'dropped')),
  owner_id uuid NOT NULL,
  summary text CHECK (char_length(summary) BETWEEN 1 AND 4000)
    CONSTRAINT bid_summary_text CHECK (summary !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  asked_minor bigint CHECK (asked_minor BETWEEN 1 AND 9007199254740991),
  starts_on date,
  ends_on date,
  -- When the funder must have it, and when it says it will answer.
  deadline_on date,
  expected_on date,
  sent_on date,
  decided_on date,
  awarded_minor bigint CHECK (awarded_minor BETWEEN 0 AND 9007199254740991),
  reason_id uuid,
  reason_list text NOT NULL DEFAULT 'result_reason' CHECK (reason_list = 'result_reason'),
  feedback text CHECK (char_length(feedback) BETWEEN 1 AND 8000)
    CONSTRAINT bid_feedback_text CHECK (feedback !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  learned text CHECK (char_length(learned) BETWEEN 1 AND 4000)
    CONSTRAINT bid_learned_text CHECK (learned !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT bid_project_dates CHECK (ends_on >= starts_on),
  CONSTRAINT bid_sent CHECK (CASE state WHEN 'preparing' THEN sent_on IS NULL
    WHEN 'dropped' THEN true ELSE sent_on IS NOT NULL END),
  CONSTRAINT bid_decided CHECK ((state IN ('won', 'lost', 'dropped')) = (decided_on IS NOT NULL)
    AND decided_on >= sent_on),
  CONSTRAINT bid_awarded CHECK ((state = 'won') = (awarded_minor IS NOT NULL)),
  CONSTRAINT bid_result CHECK (state IN ('won', 'lost', 'dropped')
    OR (reason_id IS NULL AND feedback IS NULL AND learned IS NULL)),
  FOREIGN KEY (tenant_id, funder_id) REFERENCES finder.funder (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, fund_id, funder_id) REFERENCES finder.fund (tenant_id, id, funder_id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, stage_id, state) REFERENCES finder.stage (tenant_id, id, kind)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, reason_id, reason_list) REFERENCES finder.choice (tenant_id, id, list)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, owner_id) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX bid_funder ON finder.bid (tenant_id, funder_id);
CREATE INDEX bid_fund ON finder.bid (tenant_id, fund_id) WHERE fund_id IS NOT NULL;
CREATE INDEX bid_stage ON finder.bid (tenant_id, stage_id);
CREATE INDEX bid_owner ON finder.bid (tenant_id, owner_id, state);
CREATE INDEX bid_reason ON finder.bid (tenant_id, reason_id) WHERE reason_id IS NOT NULL;
CREATE INDEX bid_deadline ON finder.bid (tenant_id, deadline_on) WHERE state = 'preparing';
CREATE INDEX bid_decided_on ON finder.bid (tenant_id, decided_on) WHERE decided_on IS NOT NULL;
CREATE INDEX bid_newest ON finder.bid (tenant_id, created_at DESC, id);
SELECT app.enable_tenant_rls('finder.bid');
CREATE TRIGGER set_created_at BEFORE INSERT ON finder.bid
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON finder.bid
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('finder.bid', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, title, funder_id, fund_id, stage_id, state, owner_id, summary,
              currency, asked_minor, starts_on, ends_on, deadline_on, expected_on, created_by,
              updated_by),
      UPDATE (title, funder_id, fund_id, stage_id, state, owner_id, summary, currency,
              asked_minor, starts_on, ends_on, deadline_on, expected_on, sent_on, decided_on,
              awarded_minor, reason_id, feedback, learned, updated_by)
   ON finder.bid TO app_api;
GRANT SELECT ON finder.bid TO app_worker;

-- What a bid asks for and says is fixed once it has left the organisation.
-- Moving it back to a stage where it is being prepared opens it again, which
-- the audit log records.
CREATE FUNCTION finder.keep_sent_bid()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.state <> 'preparing' AND NEW.state <> 'preparing'
     AND (NEW.funder_id, NEW.fund_id, NEW.currency, NEW.asked_minor)
         IS DISTINCT FROM (OLD.funder_id, OLD.fund_id, OLD.currency, OLD.asked_minor) THEN
    RAISE EXCEPTION 'What a bid asked for does not change once it has been sent.'
      USING ERRCODE = 'object_not_in_prerequisite_state', CONSTRAINT = 'bid_sent_fixed';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION finder.keep_sent_bid() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finder.keep_sent_bid() TO app_api;
CREATE TRIGGER keep_sent_bid BEFORE UPDATE ON finder.bid
  FOR EACH ROW EXECUTE FUNCTION finder.keep_sent_bid();

-- The same for a bid's questions and budget, which are rows of their own.
CREATE FUNCTION finder.keep_sent_part()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  part record;
BEGIN
  part := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  -- A bid that cannot be seen is left to the row's own policy and foreign key.
  IF EXISTS (SELECT FROM finder.bid b
              WHERE b.tenant_id = part.tenant_id AND b.id = part.bid_id
                AND b.state <> 'preparing') THEN
    RAISE EXCEPTION 'A bid''s questions and budget change only while it is being prepared.'
      USING ERRCODE = 'object_not_in_prerequisite_state', CONSTRAINT = 'bid_sent_fixed';
  END IF;
  RETURN part;
END
$function$;
REVOKE ALL ON FUNCTION finder.keep_sent_part() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finder.keep_sent_part() TO app_api;

-- A question the funder asks, how long the answer may be, and the answer.
-- answer_version_id is the kept answer it started from.
CREATE TABLE finder.bid_question (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bid_id uuid NOT NULL,
  position smallint NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 999),
  question text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 1000)
    CONSTRAINT bid_question_question_text CHECK (question !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  limit_kind text CHECK (limit_kind IN ('words', 'characters')),
  limit_count integer CHECK (limit_count BETWEEN 1 AND 100000),
  answer text CHECK (char_length(answer) BETWEEN 1 AND 20000)
    CONSTRAINT bid_question_answer_text CHECK (answer !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  ready boolean NOT NULL DEFAULT false,
  answer_version_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT bid_question_limit CHECK ((limit_kind IS NULL) = (limit_count IS NULL)),
  CONSTRAINT bid_question_ready CHECK (answer IS NOT NULL OR NOT ready),
  FOREIGN KEY (tenant_id, bid_id) REFERENCES finder.bid (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, answer_version_id) REFERENCES finder.answer_version (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX bid_question_bid ON finder.bid_question (tenant_id, bid_id, position);
CREATE INDEX bid_question_from ON finder.bid_question (tenant_id, answer_version_id)
  WHERE answer_version_id IS NOT NULL;
CREATE TRIGGER keep_sent_part BEFORE INSERT OR UPDATE OR DELETE ON finder.bid_question
  FOR EACH ROW EXECUTE FUNCTION finder.keep_sent_part();
SELECT app.enable_tenant_rls('finder.bid_question');
CREATE TRIGGER set_created_at BEFORE INSERT ON finder.bid_question
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON finder.bid_question
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, DELETE,
      INSERT (tenant_id, bid_id, position, question, limit_kind, limit_count, answer, ready,
              answer_version_id, created_by, updated_by),
      UPDATE (position, question, limit_kind, limit_count, answer, ready, answer_version_id,
              updated_by)
   ON finder.bid_question TO app_api;
GRANT SELECT ON finder.bid_question TO app_worker;

-- A line of a bid's budget: what it is for, in which year of the work, and
-- whether this funder is asked for it, the organisation pays, or somebody
-- else does.
CREATE TABLE finder.budget_line (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bid_id uuid NOT NULL,
  position smallint NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 999),
  heading_id uuid,
  heading_list text NOT NULL DEFAULT 'budget_heading' CHECK (heading_list = 'budget_heading'),
  what text NOT NULL CHECK (char_length(what) BETWEEN 1 AND 200)
    CONSTRAINT budget_line_what_text CHECK (what !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  year smallint NOT NULL DEFAULT 1 CHECK (year BETWEEN 1 AND 10),
  paid_by text NOT NULL DEFAULT 'funder' CHECK (paid_by IN ('funder', 'us', 'others')),
  amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 0 AND 9007199254740991),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, bid_id) REFERENCES finder.bid (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, heading_id, heading_list) REFERENCES finder.choice (tenant_id, id, list)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX budget_line_bid ON finder.budget_line (tenant_id, bid_id, position);
CREATE INDEX budget_line_heading ON finder.budget_line (tenant_id, heading_id)
  WHERE heading_id IS NOT NULL;
CREATE TRIGGER keep_sent_part BEFORE INSERT OR UPDATE OR DELETE ON finder.budget_line
  FOR EACH ROW EXECUTE FUNCTION finder.keep_sent_part();
SELECT app.enable_tenant_rls('finder.budget_line');
CREATE TRIGGER set_created_at BEFORE INSERT ON finder.budget_line
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
SELECT app.deny_command('finder.budget_line', 'UPDATE');
GRANT SELECT, DELETE,
      INSERT (tenant_id, bid_id, position, heading_id, what, year, paid_by, amount_minor,
              created_by)
   ON finder.budget_line TO app_api;
GRANT SELECT ON finder.budget_line TO app_worker;

-- A note on a bid, such as what a funder said on the telephone. It stays as
-- it was written.
CREATE TABLE finder.bid_note (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bid_id uuid NOT NULL,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000)
    CONSTRAINT bid_note_body_text CHECK (body !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, bid_id) REFERENCES finder.bid (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX bid_note_bid ON finder.bid_note (tenant_id, bid_id, created_at DESC);
SELECT app.enable_tenant_rls('finder.bid_note');
CREATE TRIGGER set_created_at BEFORE INSERT ON finder.bid_note
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
SELECT app.deny_command('finder.bid_note', 'UPDATE');
SELECT app.deny_command('finder.bid_note', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, bid_id, body, created_by)
   ON finder.bid_note TO app_api;
GRANT SELECT ON finder.bid_note TO app_worker;

-- A task on a bid. The task itself is the platform's (ADR 0030).
CREATE TABLE finder.bid_task (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL,
  bid_id uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT bid_task_once UNIQUE (tenant_id, task_id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES app.task (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, bid_id) REFERENCES finder.bid (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT
);
CREATE INDEX bid_task_bid ON finder.bid_task (tenant_id, bid_id);
SELECT app.enable_tenant_rls('finder.bid_task');
SELECT app.deny_command('finder.bid_task', 'UPDATE');
SELECT app.deny_command('finder.bid_task', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, task_id, bid_id)
   ON finder.bid_task TO app_api;
GRANT SELECT ON finder.bid_task TO app_worker;

-- A file kept with a bid, such as the funder's guidance or the letter that
-- came back. A row links its clean file when it is added (ADR 0030, "One
-- file, one link"). One taken off the bid is no longer listed, and its row
-- stays.
CREATE FUNCTION finder.link_file()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  PERFORM app.link_file(NEW.file_id);
  RETURN NULL;
END
$function$;
REVOKE ALL ON FUNCTION finder.link_file() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finder.link_file() TO app_api;

CREATE TABLE finder.bid_file (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bid_id uuid NOT NULL,
  file_id uuid NOT NULL,
  what text NOT NULL CHECK (char_length(what) BETWEEN 1 AND 200)
    CONSTRAINT bid_file_what_text CHECK (what !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  removed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, file_id),
  FOREIGN KEY (tenant_id, bid_id) REFERENCES finder.bid (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, file_id) REFERENCES app.file (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX bid_file_bid ON finder.bid_file (tenant_id, bid_id);
CREATE TRIGGER link_file AFTER INSERT ON finder.bid_file
  FOR EACH ROW EXECUTE FUNCTION finder.link_file();
SELECT app.enable_tenant_rls('finder.bid_file');
CREATE TRIGGER set_created_at BEFORE INSERT ON finder.bid_file
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON finder.bid_file
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('finder.bid_file', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, bid_id, file_id, what, created_by, updated_by),
      UPDATE (removed_at, updated_by)
   ON finder.bid_file TO app_api;
GRANT SELECT ON finder.bid_file TO app_worker;

-- A report the funder wants once a bid is won, and the day it was sent.
CREATE TABLE finder.bid_report (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bid_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200)
    CONSTRAINT bid_report_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  due_on date NOT NULL,
  sent_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, bid_id) REFERENCES finder.bid (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX bid_report_bid ON finder.bid_report (tenant_id, bid_id, due_on);
CREATE INDEX bid_report_due ON finder.bid_report (tenant_id, due_on) WHERE sent_on IS NULL;
SELECT app.enable_tenant_rls('finder.bid_report');
CREATE TRIGGER set_created_at BEFORE INSERT ON finder.bid_report
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON finder.bid_report
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, DELETE,
      INSERT (tenant_id, bid_id, name, due_on, sent_on, created_by, updated_by),
      UPDATE (name, due_on, sent_on, updated_by)
   ON finder.bid_report TO app_api;
GRANT SELECT ON finder.bid_report TO app_worker;

-- A request to sign a bid off, and what was put forward with it.
CREATE TABLE finder.bid_approval (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bid_id uuid NOT NULL,
  approval_request_id uuid NOT NULL,
  definition_key text NOT NULL DEFAULT 'finder.bid'
    CONSTRAINT bid_approval_key CHECK (definition_key = 'finder.bid'),
  step_id text NOT NULL DEFAULT 'sign_off'
    CONSTRAINT bid_approval_step CHECK (step_id = 'sign_off'),
  put_forward jsonb NOT NULL
    CONSTRAINT bid_approval_put_forward CHECK (jsonb_typeof(put_forward) = 'object'),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, approval_request_id),
  FOREIGN KEY (tenant_id, bid_id) REFERENCES finder.bid (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, approval_request_id, definition_key, step_id)
    REFERENCES app.approval_request (tenant_id, id, definition_key, step_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT
);
CREATE INDEX bid_approval_bid ON finder.bid_approval (tenant_id, bid_id);
SELECT app.enable_tenant_rls('finder.bid_approval');
SELECT app.deny_command('finder.bid_approval', 'UPDATE');
SELECT app.deny_command('finder.bid_approval', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, bid_id, approval_request_id, put_forward)
   ON finder.bid_approval TO app_api;
GRANT SELECT ON finder.bid_approval TO app_worker;

-- The columns the warehouse contract sends, and the ones those are chosen by.
-- What a bid says, its feedback and its notes are not granted at all.
GRANT SELECT (tenant_id, id, name) ON finder.funder TO app_warehouse;
GRANT SELECT (tenant_id, id, funder_id, name, currency, smallest_minor, largest_minor, opens_on,
              closes_on, archived_at, created_at)
  ON finder.fund TO app_warehouse;
GRANT SELECT (tenant_id, id, fund_id, score, ruled_out, decision, created_at)
  ON finder.fit_check TO app_warehouse;
GRANT SELECT (tenant_id, id, name) ON finder.stage TO app_warehouse;
GRANT SELECT (tenant_id, id, name) ON finder.choice TO app_warehouse;
GRANT SELECT (tenant_id, id, funder_id, fund_id, stage_id, state, currency, asked_minor,
              awarded_minor, deadline_on, sent_on, expected_on, decided_on, reason_id, created_at)
  ON finder.bid TO app_warehouse;
GRANT SELECT (tenant_id, id, bid_id, due_on, sent_on) ON finder.bid_report TO app_warehouse;
