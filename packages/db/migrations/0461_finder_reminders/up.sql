-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0461, up: Bid Manager emails whoever runs a bid before its
-- deadline and before each report on it is due. Until now a date was only on
-- the overview, for somebody who signed in and looked. The organisation says
-- how many days before, twice over, and either may be empty for no email.
-- One more email goes when a date has just passed. Caps copy the contracts in
-- modules/finder/src/contracts/setup.ts; test/finder/contracts.test.ts reads
-- them back.

ALTER TABLE finder.setting
  ADD COLUMN remind_days smallint DEFAULT 14 CHECK (remind_days BETWEEN 1 AND 180),
  ADD COLUMN remind_again_days smallint DEFAULT 3 CHECK (remind_again_days BETWEEN 1 AND 179),
  ADD CONSTRAINT setting_reminders CHECK (remind_again_days IS NULL
    OR (remind_days IS NOT NULL AND remind_again_days < remind_days));
GRANT INSERT (remind_days, remind_again_days), UPDATE (remind_days, remind_again_days)
   ON finder.setting TO app_api;

-- One email to one member about a bid's deadline, or about one report on it.
-- The worker writes a row for each date, step and member, so a repeat scan
-- writes nothing new, and a date that moves is reminded of again. A report
-- somebody takes off the bid takes its reminders with it.
CREATE TABLE finder.reminder (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bid_id uuid NOT NULL,
  report_id uuid,
  step text NOT NULL CHECK (step IN ('first', 'again', 'late')),
  due_on date NOT NULL,
  recipient_membership_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'skipped', 'failed')),
  outcome_code text CHECK (outcome_code IN
    ('done', 'date_moved', 'no_recipient', 'delivery_failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT reminder_once UNIQUE NULLS NOT DISTINCT
    (tenant_id, bid_id, report_id, step, due_on, recipient_membership_id),
  CONSTRAINT reminder_outcome CHECK (
    (status IN ('pending', 'sent')) = (outcome_code IS NULL)),
  FOREIGN KEY (tenant_id, bid_id) REFERENCES finder.bid (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, report_id) REFERENCES finder.bid_report (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, recipient_membership_id) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX reminder_report ON finder.reminder (tenant_id, report_id)
  WHERE report_id IS NOT NULL;
CREATE INDEX reminder_recipient ON finder.reminder (tenant_id, recipient_membership_id);
SELECT app.enable_tenant_rls('finder.reminder');
CREATE TRIGGER set_created_at BEFORE INSERT ON finder.reminder
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON finder.reminder
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('finder.reminder', 'DELETE');
GRANT SELECT, INSERT (tenant_id, bid_id, report_id, step, due_on, recipient_membership_id),
      UPDATE (status, outcome_code)
   ON finder.reminder TO app_worker;

SELECT pgboss.create_queue('platform.finder_fan_out.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('platform.finder_fan_out',
  '{"policy": "standard", "deadLetter": "platform.finder_fan_out.dead"}');
SELECT pgboss.create_queue('finder.reminder_scan.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('finder.reminder_scan',
  '{"policy": "standard", "deadLetter": "finder.reminder_scan.dead"}');
SELECT pgboss.create_queue('finder.reminder_send.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('finder.reminder_send',
  '{"policy": "exclusive", "deadLetter": "finder.reminder_send.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('platform.finder_fan_out.dead', 'platform'), ('platform.finder_fan_out', 'platform'),
         ('finder.reminder_scan.dead', 'tenant'), ('finder.reminder_scan', 'tenant'),
         ('finder.reminder_send.dead', 'tenant'), ('finder.reminder_send', 'tenant');
