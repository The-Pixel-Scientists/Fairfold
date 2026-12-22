-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0390: emailed reminders for rights requests. A subject access
-- or other rights request has a statutory deadline, and Home shows which are
-- due or late only to someone who signs in. Each morning the daily
-- platform.privacy_fan_out sends each tenant a privacy.request_reminder_scan,
-- which writes a request_reminder row for each member who may manage
-- requests, for each open request due within seven days (due_soon) or past
-- its due date (overdue), and sends a privacy.request_reminder_send job for
-- each row in the same transaction. The send job makes one attempt at one
-- row. Jobs carry ids only.
--
-- A row is kept for each request, kind, due date and member, so a repeat scan
-- writes nothing new, and a request whose due date moves (paused, then
-- resumed, or extended) is reminded again about its new date. The email names
-- the kind of request, its due date and a link, never the person it is
-- about or what they asked.

CREATE TABLE privacy.request_reminder (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('due_soon', 'overdue')),
  due_on date NOT NULL,
  recipient_membership_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'skipped', 'failed')),
  outcome_code text CHECK (outcome_code IN
    ('request_closed', 'date_moved', 'no_recipient', 'delivery_failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (request_id, kind, due_on, recipient_membership_id),
  CONSTRAINT request_reminder_outcome CHECK (
    (status IN ('pending', 'sent')) = (outcome_code IS NULL)),
  FOREIGN KEY (tenant_id, request_id) REFERENCES privacy.rights_request (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, recipient_membership_id) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX request_reminder_recipient
  ON privacy.request_reminder (tenant_id, recipient_membership_id);
SELECT app.enable_tenant_rls('privacy.request_reminder');
CREATE TRIGGER set_created_at BEFORE INSERT ON privacy.request_reminder
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON privacy.request_reminder
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
-- A reminder is written once by the scan and finished once by the send.
CREATE POLICY deny_delete ON privacy.request_reminder AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);

GRANT SELECT, INSERT (tenant_id, request_id, kind, due_on, recipient_membership_id),
      UPDATE (status, outcome_code)
   ON privacy.request_reminder TO app_worker;

SELECT pgboss.create_queue('platform.privacy_fan_out.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('platform.privacy_fan_out',
  '{"policy": "standard", "deadLetter": "platform.privacy_fan_out.dead"}');
SELECT pgboss.create_queue('privacy.request_reminder_scan.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('privacy.request_reminder_scan',
  '{"policy": "standard", "deadLetter": "privacy.request_reminder_scan.dead"}');
SELECT pgboss.create_queue('privacy.request_reminder_send.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('privacy.request_reminder_send',
  '{"policy": "exclusive", "deadLetter": "privacy.request_reminder_send.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('platform.privacy_fan_out.dead', 'platform'), ('platform.privacy_fan_out', 'platform'),
         ('privacy.request_reminder_scan.dead', 'tenant'),
         ('privacy.request_reminder_scan', 'tenant'),
         ('privacy.request_reminder_send.dead', 'tenant'),
         ('privacy.request_reminder_send', 'tenant');
