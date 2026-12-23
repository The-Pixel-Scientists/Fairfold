-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0429, up: emails to volunteers. One when staff give them a place
-- on a shift or take it away, when a shift they have a place on moves or is
-- cancelled, and when there is news of their application or a claim. The row
-- is written with the change it tells of, and the worker sends it, so a
-- change that fails sends nothing. An organisation can switch them off.

ALTER TABLE volunteers.setting ADD COLUMN emails_volunteers boolean NOT NULL DEFAULT true;
GRANT INSERT (emails_volunteers), UPDATE (emails_volunteers) ON volunteers.setting TO app_api;

-- shifts is how many places a cancelled series took from this volunteer, with
-- shift_id the first of them.
CREATE TABLE volunteers.notice (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  volunteer_id uuid NOT NULL,
  kind text NOT NULL
    CHECK (kind IN ('place_given', 'place_taken', 'shift_moved', 'shift_cancelled',
                    'application', 'claim')),
  shift_id uuid,
  shifts integer NOT NULL DEFAULT 1 CHECK (shifts BETWEEN 1 AND 1000),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'skipped', 'failed')),
  outcome_code text CHECK (outcome_code IN ('no_recipient', 'delivery_failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT notice_outcome CHECK ((status IN ('pending', 'sent')) = (outcome_code IS NULL)),
  CONSTRAINT notice_shift CHECK ((kind IN ('application', 'claim')) = (shift_id IS NULL)),
  CONSTRAINT notice_series CHECK (kind = 'shift_cancelled' OR shifts = 1),
  FOREIGN KEY (tenant_id, volunteer_id) REFERENCES volunteers.volunteer (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, shift_id) REFERENCES volunteers.shift (tenant_id, id)
    ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('volunteers.notice');
CREATE TRIGGER set_created_at BEFORE INSERT ON volunteers.notice
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON volunteers.notice
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX notice_volunteer ON volunteers.notice (tenant_id, volunteer_id, created_at);
CREATE INDEX notice_shift ON volunteers.notice (tenant_id, shift_id);
SELECT app.deny_command('volunteers.notice', 'DELETE');
-- A party merge moves a notice with the rest of what is under the volunteer.
GRANT SELECT, INSERT (tenant_id, volunteer_id, kind, shift_id, shifts), UPDATE (volunteer_id)
   ON volunteers.notice TO app_api;
GRANT SELECT, UPDATE (status, outcome_code) ON volunteers.notice TO app_worker;

SELECT pgboss.create_queue('volunteers.notice_send.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('volunteers.notice_send',
  '{"policy": "exclusive", "deadLetter": "volunteers.notice_send.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('volunteers.notice_send.dead', 'tenant'), ('volunteers.notice_send', 'tenant');
