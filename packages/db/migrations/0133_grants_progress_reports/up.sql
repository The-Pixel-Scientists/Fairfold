-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0133, up: progress reports an award owes, with their due dates,
-- so staff can see which are late and send one back.
--
-- A progress report is a title, such as "Year 1 report", and a due date that
-- staff set on an application with an accepted decision. Its state moves
-- from due to submitted when the applicant sends it, then to accepted, or
-- back to returned for the applicant to send again. The report's text, and
-- the reason it was sent back, are messages on the application's thread
-- (migration 0052), so subject access and erasure already cover them; this
-- row holds ids, dates and the state only. A title is the funder's own
-- words and must not name a person. How late a report is, and so which step
-- of the overdue ladder it is on, comes from its due date when it is read.
-- Staff chase a report not yet sent with a reminder, also a message; the row
-- counts them and keeps when the last went.
--
-- Each round says when its reports are due soon and when a late one is
-- escalated, in days, so each funder sets its own ladder. And a stage's
-- kind of review becomes any key of a fixed shape (migration 0131 allowed
-- five), so a funder's own kinds of review need no further migration.

ALTER TABLE grants.round
  ADD COLUMN report_due_soon_days integer NOT NULL DEFAULT 14
    CONSTRAINT round_report_due_soon_days CHECK (report_due_soon_days BETWEEN 1 AND 365),
  ADD COLUMN report_escalate_after_days integer NOT NULL DEFAULT 28
    CONSTRAINT round_report_escalate_after_days
      CHECK (report_escalate_after_days BETWEEN 1 AND 365);
GRANT INSERT (report_due_soon_days, report_escalate_after_days),
      UPDATE (report_due_soon_days, report_escalate_after_days)
   ON grants.round TO app_api;

ALTER TABLE grants.stage
  DROP CONSTRAINT stage_review_kind,
  ADD CONSTRAINT stage_review_kind CHECK (review_kind ~ '^[a-z][a-z0-9_]{0,39}$');

CREATE TABLE grants.progress_report (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  title text NOT NULL
    CONSTRAINT progress_report_title_length CHECK (char_length(title) BETWEEN 1 AND 120)
    CONSTRAINT progress_report_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  due_on date NOT NULL,
  state text NOT NULL DEFAULT 'due'
    CHECK (state IN ('due', 'submitted', 'returned', 'accepted')),
  submitted_at timestamptz,
  submitted_message_id uuid,
  reviewed_at timestamptz,
  reviewed_by uuid,
  reminders integer NOT NULL DEFAULT 0 CHECK (reminders BETWEEN 0 AND 1000),
  reminded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  -- A report that has been sent holds the time and the message it was sent in.
  CONSTRAINT progress_report_sent CHECK (
    (state = 'due') = (submitted_at IS NULL) AND (submitted_at IS NULL) = (submitted_message_id IS NULL)),
  -- Only an accepted or returned report has been reviewed.
  CONSTRAINT progress_report_reviewed CHECK (
    (state IN ('accepted', 'returned')) = (reviewed_at IS NOT NULL)
    AND (reviewed_at IS NULL) = (reviewed_by IS NULL)),
  CONSTRAINT progress_report_reminded CHECK ((reminders = 0) = (reminded_at IS NULL)),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, submitted_message_id) REFERENCES app.message (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, reviewed_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX progress_report_application ON grants.progress_report (tenant_id, application_id);
CREATE INDEX progress_report_open ON grants.progress_report (tenant_id, due_on)
  WHERE state <> 'accepted';
SELECT app.enable_tenant_rls('grants.progress_report');
GRANT SELECT, DELETE,
      INSERT (tenant_id, application_id, title, due_on, created_by),
      UPDATE (state, submitted_at, submitted_message_id, reviewed_at, reviewed_by, reminders,
              reminded_at)
   ON grants.progress_report TO app_api;
