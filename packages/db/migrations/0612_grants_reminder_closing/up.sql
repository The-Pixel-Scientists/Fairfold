-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0612, up: a draft's closing reminder counts for the deadline it
-- was about. A round or one organisation given longer moves the deadline, and
-- an applicant told "closes in 2 days" was not told again 2 days before the
-- new one. grants.reminder_email.moved_to, which holds the date a late report
-- was moved to (0490), now also holds the date a draft closes, in the round's
-- own time zone.

-- Each earlier reminder went out its number of days before the deadline it
-- was about, so that is the date it counts for. One sent late, as when the
-- setting was switched on late, comes out later than its deadline, which only
-- makes it count for a little longer.
UPDATE grants.reminder_email AS e
   SET moved_to = pg_catalog.timezone(r.timezone, e.created_at)::date + e.occurrence
  FROM grants.application AS a
  JOIN grants.round AS r ON r.tenant_id = a.tenant_id AND r.id = a.round_id
 WHERE e.kind = 'draft_closing' AND a.tenant_id = e.tenant_id AND a.id = e.application_id;

DROP INDEX grants.reminder_email_application_once;
CREATE UNIQUE INDEX reminder_email_application_once
  ON grants.reminder_email (tenant_id, application_id, kind, occurrence, moved_to)
  NULLS NOT DISTINCT WHERE application_id IS NOT NULL;
