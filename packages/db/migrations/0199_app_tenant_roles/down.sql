-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0199, down: only the shipped roles again, with their shipped
-- permissions, and the checks from migration 0140.
--
-- Row-level security hides every tenant's rows from migrator, so this cannot
-- look for memberships that hold a role of the funder's own first, but
-- adding a check reads every row whatever the policies. Each restore runs in
-- a block that turns the check's violation into a clear error, and the
-- rollback then changes nothing. It never deletes or rewrites data: change
-- those memberships and revoke those invitations first, or restore the
-- backup taken before the rollback (ADR 0003).

DROP TRIGGER check_custom_roles ON app.invitation;
DROP TRIGGER check_custom_roles ON app.membership;
DROP FUNCTION app.check_custom_roles();

DO $restore$
BEGIN
  ALTER TABLE app.invitation DROP CONSTRAINT invitation_roles_check;
  ALTER TABLE app.invitation ADD CONSTRAINT invitation_roles_check CHECK (
    array_ndims(roles) = 1 AND cardinality(roles) > 0
    AND roles <@ ARRAY['tenant_admin', 'programme_manager', 'reviewer', 'due_diligence_officer',
                       'data_protection_lead', 'analyst', 'payments_preparer',
                       'payments_approver', 'payments_releaser']);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0199 cannot be rolled back: invitation_roles_check fails because an invitation still holds a role of the funder''s own.'
    USING HINT = 'Revoke or change those invitations first, or restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$restore$;

DO $restore$
BEGIN
  ALTER TABLE app.membership DROP CONSTRAINT membership_roles_check;
  ALTER TABLE app.membership ADD CONSTRAINT membership_roles_check CHECK (
    array_ndims(roles) = 1 AND cardinality(roles) > 0
    AND roles <@ ARRAY['tenant_admin', 'programme_manager', 'reviewer', 'due_diligence_officer',
                       'data_protection_lead', 'analyst', 'payments_preparer',
                       'payments_approver', 'payments_releaser', 'applicant']);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0199 cannot be rolled back: membership_roles_check fails because a membership still holds a role of the funder''s own.'
    USING HINT = 'Change those memberships first, or restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$restore$;

DROP FUNCTION app.known_role_keys(text[], text[]);
DROP TABLE app.tenant_role;
DROP FUNCTION app.keep_held_role();
