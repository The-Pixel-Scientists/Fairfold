-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0494, up: emails that remind a client of an appointment (ADR
-- 0099). Two people have to say yes first: the organisation, for a service
-- (cases.service.reminder_days), and the client (cases.client.email_reminders).
--
-- The worker acts for no member, so until now it could see no restricted
-- case, and it held no right on a case at all. It is given the few columns a
-- reminder needs, and only on the rows where both have said yes: whatever
-- the job asks for, the database shows it no address of anybody else. It
-- can read no name, service name, kind of appointment, place or note.

-- How many days before an appointment its reminder goes. Null sends none.
ALTER TABLE cases.service
  ADD COLUMN reminder_days smallint CHECK (reminder_days BETWEEN 1 AND 7);
GRANT INSERT (reminder_days), UPDATE (reminder_days) ON cases.service TO app_api;

-- Whether the person has agreed to be emailed at the address held for them.
ALTER TABLE cases.client
  ADD COLUMN email_reminders boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT client_reminders CHECK (NOT email_reminders OR email <> '');
GRANT INSERT (email_reminders), UPDATE (email_reminders) ON cases.client TO app_api;

-- An address that goes takes the agreement with it, whoever clears it:
-- cases.erase() does, and knows nothing of reminders.
CREATE FUNCTION cases.end_reminders()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  NEW.email_reminders := false;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION cases.end_reminders() FROM PUBLIC;
CREATE TRIGGER end_reminders BEFORE UPDATE OF email ON cases.client
  FOR EACH ROW WHEN (NEW.email = '') EXECUTE FUNCTION cases.end_reminders();

-- One email about one appointment at one time, so a repeat scan writes
-- nothing new and an appointment that moves is reminded of again. It holds
-- no address and no words.
ALTER TABLE cases.appointment
  ADD CONSTRAINT appointment_of_case UNIQUE (tenant_id, case_id, id);
CREATE INDEX appointment_ahead ON cases.appointment (tenant_id, starts_at)
  WHERE state = 'booked';
CREATE TABLE cases.appointment_reminder (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  appointment_id uuid NOT NULL,
  starts_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'skipped', 'failed')),
  outcome_code text CHECK (outcome_code IN ('not_wanted', 'delivery_failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT appointment_reminder_once UNIQUE (tenant_id, appointment_id, starts_at),
  CONSTRAINT appointment_reminder_outcome CHECK (
    (status IN ('pending', 'sent')) = (outcome_code IS NULL)),
  FOREIGN KEY (tenant_id, case_id) REFERENCES cases."case" (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, case_id, appointment_id)
    REFERENCES cases.appointment (tenant_id, case_id, id) ON DELETE RESTRICT
);
CREATE INDEX appointment_reminder_case ON cases.appointment_reminder (tenant_id, case_id);
SELECT app.enable_tenant_rls('cases.appointment_reminder');
CREATE TRIGGER set_created_at BEFORE INSERT ON cases.appointment_reminder
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON cases.appointment_reminder
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('cases.appointment_reminder', 'DELETE');

-- ------------------------------------------------- what the worker may see

-- A client who agreed, and still has an address to write to.
ALTER POLICY reach_select ON cases.client TO app_api, app_operator;
CREATE POLICY reach_select_worker ON cases.client AS RESTRICTIVE FOR SELECT TO app_worker
  USING (email_reminders AND erased_at IS NULL);

-- Their cases that have not ended, in a service that sends reminders.
ALTER POLICY reach_select ON cases."case" TO app_api, app_operator;
CREATE POLICY reach_select_worker ON cases."case" AS RESTRICTIVE FOR SELECT TO app_worker
  USING (closed_on IS NULL AND erased_at IS NULL
    AND EXISTS (SELECT FROM cases.client p
                 WHERE p.tenant_id = "case".tenant_id AND p.id = "case".client_id)
    AND EXISTS (SELECT FROM cases.service s
                 WHERE s.tenant_id = "case".tenant_id AND s.id = "case".service_id
                   AND s.reminder_days IS NOT NULL));

-- What is booked on those cases.
ALTER POLICY reach_select ON cases.appointment TO app_api, app_operator;
CREATE POLICY reach_select_worker ON cases.appointment AS RESTRICTIVE FOR SELECT TO app_worker
  USING (state = 'booked' AND EXISTS (
    SELECT FROM cases."case" c
     WHERE c.tenant_id = appointment.tenant_id AND c.id = appointment.case_id));

-- A member sees the reminders of the cases they reach. The worker writes one
-- only for an appointment it sees, at the time it is booked for, and sees
-- every one it wrote, so it can say that one is no longer wanted.
CREATE POLICY reach_select ON cases.appointment_reminder AS RESTRICTIVE FOR SELECT
  TO app_api, app_operator USING (EXISTS (
    SELECT FROM cases."case" c
     WHERE c.tenant_id = appointment_reminder.tenant_id AND c.id = appointment_reminder.case_id));
CREATE POLICY reach_insert ON cases.appointment_reminder AS RESTRICTIVE FOR INSERT
  TO app_api, app_worker, app_operator WITH CHECK (EXISTS (
    SELECT FROM cases.appointment a
     WHERE a.tenant_id = appointment_reminder.tenant_id
       AND a.case_id = appointment_reminder.case_id
       AND a.id = appointment_reminder.appointment_id
       AND a.starts_at = appointment_reminder.starts_at));

GRANT SELECT (tenant_id, id, reminder_days) ON cases.service TO app_worker;
GRANT SELECT (tenant_id, id, email, email_reminders, person_id, erased_at)
   ON cases.client TO app_worker;
GRANT SELECT (tenant_id, id, client_id, service_id, closed_on, erased_at)
   ON cases."case" TO app_worker;
GRANT SELECT (tenant_id, id, case_id, starts_at, state) ON cases.appointment TO app_worker;
GRANT SELECT ON cases.appointment_reminder TO app_api;
GRANT SELECT, INSERT (tenant_id, case_id, appointment_id, starts_at),
      UPDATE (status, outcome_code)
   ON cases.appointment_reminder TO app_worker;

SELECT pgboss.create_queue('cases.reminder_scan.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('cases.reminder_scan',
  '{"policy": "standard", "deadLetter": "cases.reminder_scan.dead"}');
SELECT pgboss.create_queue('cases.reminder_send.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('cases.reminder_send',
  '{"policy": "exclusive", "deadLetter": "cases.reminder_send.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('cases.reminder_scan.dead', 'tenant'), ('cases.reminder_scan', 'tenant'),
         ('cases.reminder_send.dead', 'tenant'), ('cases.reminder_send', 'tenant');
