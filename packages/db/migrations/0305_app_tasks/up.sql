-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0305, up: tasks on any record (issue 179).
--
-- - app.task: a piece of work, with who does it, when it is due and where
--   it stands. A platform record (ADR 0030): nothing here knows what a task
--   is about. Each tool links its own records to tasks through its own join
--   table, with composite foreign keys, never a polymorphic owner column.
--   A task made by a template, when an application reaches a stage or an
--   award moves on, has no member who made it; every other task has one.
--   The database sets when a task was done.
-- - Join tables: grants.application_task (an application, so a grant),
--   crm.organisation_task (an organisation), finance.payment_task (a
--   payment request) and governance.meeting_task (a board meeting). A task
--   belongs to one record, once.
-- - grants.task_template: a task a round makes for itself: when an
--   application enters one of its stages, when its award is released, or
--   when the grantee accepts the agreement. Due a number of days later, for
--   the application's owner, a chosen member, or nobody yet.
--
-- A task's title and detail are staff's own account of work to do, written
-- as configuration is. Every table is the tenant's own under row-level
-- security; tenant_id comes from app.current_tenant_id() on insert.

CREATE TABLE app.task (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL
    CONSTRAINT task_title_length CHECK (char_length(title) BETWEEN 1 AND 200)
    CONSTRAINT task_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  detail text NOT NULL DEFAULT ''
    CONSTRAINT task_detail_length CHECK (char_length(detail) <= 2000)
    CONSTRAINT task_detail_text CHECK (detail !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
  assignee_id uuid,
  due_on date CHECK (due_on >= DATE '2000-01-01'),
  automatic boolean NOT NULL DEFAULT false,
  done_at timestamptz,
  done_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  UNIQUE (tenant_id, id),
  CONSTRAINT task_made_by CHECK (automatic OR created_by IS NOT NULL),
  CONSTRAINT task_done CHECK ((status = 'open') = (done_at IS NULL)),
  FOREIGN KEY (tenant_id, assignee_id) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, done_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX task_assignee_open ON app.task (tenant_id, assignee_id, due_on) WHERE status = 'open';
CREATE INDEX task_assignee ON app.task (tenant_id, assignee_id);
CREATE INDEX task_done_by ON app.task (tenant_id, done_by) WHERE done_by IS NOT NULL;
CREATE INDEX task_created_by ON app.task (tenant_id, created_by) WHERE created_by IS NOT NULL;
CREATE INDEX task_updated_by ON app.task (tenant_id, updated_by) WHERE updated_by IS NOT NULL;
SELECT app.enable_tenant_rls('app.task');
SELECT app.deny_command('app.task', 'DELETE');

-- Finishing or cancelling a task sets when; opening it again clears it.
CREATE FUNCTION app.set_task_done()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_at := pg_catalog.now();
    NEW.done_at := CASE WHEN NEW.status = 'open' THEN NULL ELSE pg_catalog.now() END;
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.done_at := CASE WHEN NEW.status = 'open' THEN NULL ELSE pg_catalog.now() END;
  ELSE
    NEW.done_at := OLD.done_at;
  END IF;
  IF NEW.status = 'open' THEN
    NEW.done_by := NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.created_at, NEW.created_by, NEW.automatic)
       IS DISTINCT FROM (OLD.created_at, OLD.created_by, OLD.automatic) THEN
    RAISE EXCEPTION 'A task keeps who made it and when.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'task_made_fixed';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER set_task_done BEFORE INSERT OR UPDATE ON app.task
  FOR EACH ROW EXECUTE FUNCTION app.set_task_done();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON app.task
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      INSERT (tenant_id, title, detail, status, assignee_id, due_on, automatic, created_by, updated_by),
      UPDATE (title, detail, status, assignee_id, due_on, done_by, updated_by)
   ON app.task TO app_api;

CREATE TABLE grants.application_task (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL,
  application_id uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT application_task_once UNIQUE (tenant_id, task_id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES app.task (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX application_task_application ON grants.application_task (tenant_id, application_id);
SELECT app.enable_tenant_rls('grants.application_task');
SELECT app.deny_command('grants.application_task', 'UPDATE');
SELECT app.deny_command('grants.application_task', 'DELETE');
GRANT SELECT, INSERT (tenant_id, task_id, application_id) ON grants.application_task TO app_api;

CREATE TABLE crm.organisation_task (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT organisation_task_once UNIQUE (tenant_id, task_id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES app.task (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, organisation_id)
    REFERENCES party.organisation (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX organisation_task_organisation ON crm.organisation_task (tenant_id, organisation_id);
SELECT app.enable_tenant_rls('crm.organisation_task');
SELECT app.deny_command('crm.organisation_task', 'DELETE');
-- Erased is final (ADR 0027): no task is put on an erased organisation.
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF organisation_id ON crm.organisation_task
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('organisation_id');
-- A merge moves the loser's tasks to the organisation kept.
GRANT SELECT, INSERT (tenant_id, task_id, organisation_id), UPDATE (organisation_id)
   ON crm.organisation_task TO app_api;

CREATE TABLE finance.payment_task (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL,
  payment_request_id uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT payment_task_once UNIQUE (tenant_id, task_id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES app.task (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, payment_request_id)
    REFERENCES finance.payment_request (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX payment_task_request ON finance.payment_task (tenant_id, payment_request_id);
SELECT app.enable_tenant_rls('finance.payment_task');
SELECT app.deny_command('finance.payment_task', 'UPDATE');
SELECT app.deny_command('finance.payment_task', 'DELETE');
GRANT SELECT, INSERT (tenant_id, task_id, payment_request_id) ON finance.payment_task TO app_api;

CREATE TABLE governance.meeting_task (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL,
  meeting_id uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT meeting_task_once UNIQUE (tenant_id, task_id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES app.task (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, meeting_id)
    REFERENCES governance.meeting (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX meeting_task_meeting ON governance.meeting_task (tenant_id, meeting_id);
SELECT app.enable_tenant_rls('governance.meeting_task');
SELECT app.deny_command('governance.meeting_task', 'UPDATE');
SELECT app.deny_command('governance.meeting_task', 'DELETE');
GRANT SELECT, INSERT (tenant_id, task_id, meeting_id) ON governance.meeting_task TO app_api;

CREATE TABLE grants.task_template (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL,
  trigger text NOT NULL CHECK (trigger IN ('stage_entered', 'award_released', 'agreement_accepted')),
  stage_id uuid,
  title text NOT NULL
    CONSTRAINT task_template_title_length CHECK (char_length(title) BETWEEN 1 AND 200)
    CONSTRAINT task_template_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  detail text NOT NULL DEFAULT ''
    CONSTRAINT task_template_detail_length CHECK (char_length(detail) <= 2000)
    CONSTRAINT task_template_detail_text CHECK (detail !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  due_days integer NOT NULL DEFAULT 7 CHECK (due_days BETWEEN 0 AND 365),
  assign_to text NOT NULL DEFAULT 'owner' CHECK (assign_to IN ('owner', 'member', 'nobody')),
  assignee_id uuid,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 1000000),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT task_template_place UNIQUE (tenant_id, round_id, position),
  CONSTRAINT task_template_stage CHECK ((trigger = 'stage_entered') = (stage_id IS NOT NULL)),
  CONSTRAINT task_template_assignee CHECK ((assign_to = 'member') = (assignee_id IS NOT NULL)),
  FOREIGN KEY (tenant_id, round_id) REFERENCES grants.round (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, stage_id) REFERENCES grants.stage (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, assignee_id) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX task_template_stage ON grants.task_template (tenant_id, stage_id)
  WHERE stage_id IS NOT NULL;
CREATE INDEX task_template_assignee ON grants.task_template (tenant_id, assignee_id)
  WHERE assignee_id IS NOT NULL;
CREATE INDEX task_template_created_by ON grants.task_template (tenant_id, created_by);
CREATE INDEX task_template_updated_by ON grants.task_template (tenant_id, updated_by);
SELECT app.enable_tenant_rls('grants.task_template');
CREATE TRIGGER set_updated_at BEFORE UPDATE ON grants.task_template
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, DELETE,
      INSERT (tenant_id, round_id, trigger, stage_id, title, detail, due_days, assign_to,
              assignee_id, position, created_by, updated_by),
      UPDATE (trigger, stage_id, title, detail, due_days, assign_to, assignee_id, position,
              updated_by)
   ON grants.task_template TO app_api;
