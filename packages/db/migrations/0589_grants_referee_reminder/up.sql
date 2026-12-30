-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0589, up: a referee who has not answered is reminded once, and can be
-- told what the project is (ADR 0117).
--
-- `project` is a line whoever asks writes about it. The referee reads it on the
-- page their link opens, and never in an email. `reminded_at` is when the worker
-- sent the one reminder for the link that is out, and `reminder_failed` says that
-- it could not be delivered, so it is not tried every hour. A new link clears
-- both. The worker could read no name or address of a referee until now, and
-- still reads nothing they wrote.

ALTER TABLE grants.reference
  ADD COLUMN project text NOT NULL DEFAULT '' CHECK (char_length(project) <= 300)
    CONSTRAINT reference_project_text CHECK (project !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  ADD COLUMN reminded_at timestamptz,
  ADD COLUMN reminder_failed boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT reference_reminder_tried CHECK (reminded_at IS NOT NULL OR NOT reminder_failed);
GRANT INSERT (project), UPDATE (reminded_at, reminder_failed) ON grants.reference TO app_api;
GRANT SELECT (name, email, status, asked_at, expires_at, reminded_at),
      UPDATE (reminded_at, reminder_failed)
   ON grants.reference TO app_worker;

-- One waiting job for each reference, found by the hourly scan for reminders.
SELECT pgboss.create_queue('grants.referee_reminder.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('grants.referee_reminder',
  '{"policy": "exclusive", "deadLetter": "grants.referee_reminder.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('grants.referee_reminder.dead', 'tenant'), ('grants.referee_reminder', 'tenant');
