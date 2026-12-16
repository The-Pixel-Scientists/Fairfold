-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0312 (issue 192): scheduled reports. A member who reads a
-- warehouse report can have it emailed, weekly or monthly at an hour in the
-- funder's time zone, to themselves or to a team they are in. The email
-- carries the report's name and a link, never a figure: the figures are
-- worked out when someone opens the report (ADR 0032), so a sent email
-- holds nothing the disclosure rule or a role should have kept back.
--
-- report_schedule holds each member's schedule, one per report, and when
-- it next falls due. The hourly platform.report_fan_out sends each tenant
-- an insight.report_schedule_scan, which writes a report_email row for each
-- recipient of each schedule due, moves the schedule on, and sends an
-- insight.report_email_send job for each row in the same transaction. The
-- send job makes one attempt at one row. Jobs carry ids only.

CREATE TABLE insight.report_schedule (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL,
  frequency text NOT NULL CHECK (frequency IN ('weekly', 'monthly')),
  -- A weekday, 1 for Monday, or a day of the month up to the 28th, which
  -- every month has.
  day smallint NOT NULL,
  hour smallint NOT NULL CHECK (hour BETWEEN 0 AND 23),
  recipients text NOT NULL CHECK (recipients IN ('me', 'team')),
  team_id uuid,
  paused_at timestamptz,
  next_send_at timestamptz NOT NULL,
  last_sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, report_id, created_by),
  CONSTRAINT report_schedule_day CHECK (
    (frequency = 'weekly' AND day BETWEEN 1 AND 7)
    OR (frequency = 'monthly' AND day BETWEEN 1 AND 28)),
  CONSTRAINT report_schedule_team CHECK ((recipients = 'team') = (team_id IS NOT NULL)),
  FOREIGN KEY (tenant_id, report_id) REFERENCES insight.report_definition (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, team_id) REFERENCES app.team (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX report_schedule_due ON insight.report_schedule (tenant_id, next_send_at)
  WHERE paused_at IS NULL;
CREATE INDEX report_schedule_team ON insight.report_schedule (tenant_id, team_id)
  WHERE team_id IS NOT NULL;
SELECT app.enable_tenant_rls('insight.report_schedule');
CREATE TRIGGER set_created_at BEFORE INSERT ON insight.report_schedule
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON insight.report_schedule
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TABLE insight.report_email (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id uuid NOT NULL,
  recipient_membership_id uuid NOT NULL,
  due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'skipped', 'failed')),
  outcome_code text CHECK (outcome_code IN
    ('report_archived', 'no_recipient', 'switched_off', 'delivery_failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (schedule_id, recipient_membership_id, due_at),
  CONSTRAINT report_email_outcome CHECK (
    (status IN ('pending', 'sent')) = (outcome_code IS NULL)),
  FOREIGN KEY (tenant_id, schedule_id) REFERENCES insight.report_schedule (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, recipient_membership_id) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX report_email_recipient ON insight.report_email (tenant_id, recipient_membership_id);
SELECT app.enable_tenant_rls('insight.report_email');
CREATE TRIGGER set_created_at BEFORE INSERT ON insight.report_email
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON insight.report_email
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
-- An email is written once by the scan and finished once by the send.
CREATE POLICY deny_delete ON insight.report_email AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);

GRANT SELECT, DELETE,
      INSERT (tenant_id, report_id, frequency, day, hour, recipients, team_id, next_send_at,
              created_by, updated_by),
      UPDATE (frequency, day, hour, recipients, team_id, paused_at, next_send_at, updated_by)
   ON insight.report_schedule TO app_api;
GRANT SELECT, UPDATE (next_send_at, last_sent_at) ON insight.report_schedule TO app_worker;
-- The schedule's page shows when each email went.
GRANT SELECT ON insight.report_email TO app_api;
GRANT SELECT, INSERT (tenant_id, schedule_id, recipient_membership_id, due_at),
      UPDATE (status, outcome_code)
   ON insight.report_email TO app_worker;
-- The scan sends a team's schedule to the team's members as they are then,
-- and the email names the team.
GRANT SELECT (tenant_id, id, team_id, membership_id, removed_at) ON app.team_member TO app_worker;
GRANT SELECT (tenant_id, id, name) ON app.team TO app_worker;

SELECT pgboss.create_queue('platform.report_fan_out.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('platform.report_fan_out',
  '{"policy": "standard", "deadLetter": "platform.report_fan_out.dead"}');
SELECT pgboss.create_queue('insight.report_schedule_scan.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('insight.report_schedule_scan',
  '{"policy": "standard", "deadLetter": "insight.report_schedule_scan.dead"}');
SELECT pgboss.create_queue('insight.report_email_send.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('insight.report_email_send',
  '{"policy": "exclusive", "deadLetter": "insight.report_email_send.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('platform.report_fan_out.dead', 'platform'), ('platform.report_fan_out', 'platform'),
         ('insight.report_schedule_scan.dead', 'tenant'),
         ('insight.report_schedule_scan', 'tenant'),
         ('insight.report_email_send.dead', 'tenant'), ('insight.report_email_send', 'tenant');
