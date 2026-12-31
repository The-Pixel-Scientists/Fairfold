-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0612, down: a draft has one reminder for each number of days
-- again, whatever its deadline. The first of each is kept.

DELETE FROM grants.reminder_email AS e
 USING grants.reminder_email AS kept
 WHERE e.kind = 'draft_closing' AND kept.kind = e.kind
   AND kept.tenant_id = e.tenant_id AND kept.application_id = e.application_id
   AND kept.occurrence = e.occurrence
   AND (kept.created_at, kept.id) < (e.created_at, e.id);
DROP INDEX grants.reminder_email_application_once;
UPDATE grants.reminder_email SET moved_to = NULL WHERE kind = 'draft_closing';
CREATE UNIQUE INDEX reminder_email_application_once
  ON grants.reminder_email (tenant_id, application_id, kind, occurrence)
  WHERE application_id IS NOT NULL;
