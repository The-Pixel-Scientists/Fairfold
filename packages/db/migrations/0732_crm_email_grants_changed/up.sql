-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0732, up: when the grants a logged email is on were last chosen,
-- so a change made from an older copy is refused (ADR 0089). Null while they
-- are as they were when the email was logged. It is the one column of a
-- logged email the API may write: an email still never changes.

ALTER TABLE crm.logged_email ADD COLUMN grants_changed_at timestamptz;
DROP POLICY deny_update ON crm.logged_email;
CREATE POLICY deny_update ON crm.logged_email AS RESTRICTIVE FOR UPDATE
  TO app_worker, app_queue, app_auth USING (false);
GRANT UPDATE (grants_changed_at) ON crm.logged_email TO app_api;
