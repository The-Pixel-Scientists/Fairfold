-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0388, up: the operator invites a first administrator again
-- (#152).
--
-- tenant:create makes an organisation and then emails its first
-- administrator. If the relay refuses that email, or the invitation runs out
-- unanswered, the organisation has nobody to invite anyone, and running the
-- command again stops at the taken slug. tenant:invite-admin finds the
-- organisation through the worker's fan-out of tenant ids, and, only while
-- it has no member, revokes any invitation still pending and sends a new one.
--
-- As app_worker, with that tenant set:
-- - it reads the tenant's name, for the email's subject and wording. The
--   name is on every public page of the funder; row-level security keeps the
--   read to the tenant set, as for the slug (0193) and time zone (0120).
-- - it revokes a pending invitation the operator sent. It may set the
--   status alone, on a row with no inviter, and only to pending or revoked,
--   so it never touches an invitation a member sent and never accepts one.
--   keep_final_invitation (0015) still refuses any change to an accepted or
--   revoked invitation, so revoked is final.

GRANT SELECT (name) ON app.tenant TO app_worker;

GRANT UPDATE (status) ON app.invitation TO app_worker;
CREATE POLICY invitation_revoke_by_operator ON app.invitation AS RESTRICTIVE FOR UPDATE
  TO app_worker
  USING (created_by IS NULL)
  WITH CHECK (created_by IS NULL AND status IN ('pending', 'revoked'));
