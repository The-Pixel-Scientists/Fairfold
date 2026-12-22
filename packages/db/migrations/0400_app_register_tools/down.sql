-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0400, down: restore the checks as migrations 0199 and 0180 wrote
-- them, in the reverse of the order up.sql changes them.
--
-- Row-level security hides every tenant's rows from migrator, so this cannot
-- look for offending rows first, but adding a check reads every row whatever
-- the policies. Each restore runs in a block that turns the check's
-- violation into a clear error, and the rollback then changes nothing. It
-- never deletes or rewrites data: change those roles and remove those
-- switches first, or restore the backup taken before the rollback (ADR 0003).

ALTER TABLE app.tenant_role DROP CONSTRAINT tenant_role_key_not_fixed;
ALTER TABLE app.tenant_role ADD CONSTRAINT tenant_role_key_not_fixed
  CHECK (key NOT IN ('tenant_admin', 'data_protection_lead', 'applicant'));

DO $restore$
BEGIN
  ALTER TABLE app.invitation DROP CONSTRAINT invitation_roles_check;
  ALTER TABLE app.invitation ADD CONSTRAINT invitation_roles_check CHECK (
    array_ndims(roles) = 1 AND cardinality(roles) > 0
    AND app.known_role_keys(roles,
          ARRAY['tenant_admin', 'programme_manager', 'reviewer', 'due_diligence_officer',
                'data_protection_lead', 'analyst', 'payments_preparer',
                'payments_approver', 'payments_releaser']));
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0400 cannot be rolled back: invitation_roles_check fails because an invitation still holds one of the roles it admitted.'
    USING HINT = 'Revoke or change those invitations first, or restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$restore$;

DO $restore$
BEGIN
  ALTER TABLE app.membership DROP CONSTRAINT membership_roles_check;
  ALTER TABLE app.membership ADD CONSTRAINT membership_roles_check CHECK (
    array_ndims(roles) = 1 AND cardinality(roles) > 0
    AND app.known_role_keys(roles,
          ARRAY['tenant_admin', 'programme_manager', 'reviewer', 'due_diligence_officer',
                'data_protection_lead', 'analyst', 'payments_preparer',
                'payments_approver', 'payments_releaser', 'applicant']));
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0400 cannot be rolled back: membership_roles_check fails because a membership still holds one of the roles it admitted.'
    USING HINT = 'Change those memberships first, or restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$restore$;

DO $restore$
BEGIN
  ALTER TABLE app.tenant_module DROP CONSTRAINT tenant_module_module_check;
  ALTER TABLE app.tenant_module ADD CONSTRAINT tenant_module_module_check
    CHECK (module IN (
      'grants', 'crm', 'assure', 'forms', 'privacy', 'insight', 'impact', 'finance',
      'governance', 'engage', 'connect'));
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0400 cannot be rolled back: tenant_module_module_check fails because a tenant still has a row for one of the tools it registered.'
    USING HINT = 'Remove those rows first, or restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$restore$;
