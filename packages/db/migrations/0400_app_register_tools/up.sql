-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0400, up: let a tenant's switches name the twelve tools after v1.0,
-- and let memberships and invitations hold the roles they bring. The tools are
-- Activities (dca), Fund Accounting (funds), Recruitment (people),
-- Volunteers, the Field App (field), the Bid Manager (finder), Fundraising,
-- Case Management (cases), Membership, the Assistant (assist), the Funding Map
-- (atlas) and the Organisation Profile (passport).
--
-- Each check keeps its name and shape and only widens, but for the last, which
-- refuses one key no funder can have a row for yet, so every existing row
-- still passes. No row is read, written or rewritten, and no grant, policy
-- or column changes. The lists copy moduleIds, and roles with plannedRoles, in
-- packages/domain/src/platform.
-- A tool with no row stays off (ADR 0024), and no settings page, operator
-- command or seed writes a row for a tool whose `ready` mark is still false.

ALTER TABLE app.tenant_module DROP CONSTRAINT tenant_module_module_check;
ALTER TABLE app.tenant_module ADD CONSTRAINT tenant_module_module_check
  CHECK (module IN (
    'grants', 'crm', 'assure', 'forms', 'privacy', 'insight', 'impact', 'finance', 'governance',
    'engage', 'connect', 'dca', 'funds', 'people', 'volunteers', 'field', 'finder',
    'fundraising', 'cases', 'membership', 'assist', 'atlas', 'passport'));

ALTER TABLE app.membership DROP CONSTRAINT membership_roles_check;
ALTER TABLE app.membership ADD CONSTRAINT membership_roles_check CHECK (
  array_ndims(roles) = 1 AND cardinality(roles) > 0
  AND app.known_role_keys(roles,
        ARRAY['tenant_admin', 'programme_manager', 'reviewer', 'due_diligence_officer',
              'data_protection_lead', 'analyst', 'payments_preparer',
              'payments_approver', 'payments_releaser',
              'funds_manager', 'funds_approver', 'activities_manager',
              'purchasing_approver', 'fundraiser', 'gift_aid_claimer',
              'volunteer_coordinator', 'recruiter', 'membership_manager',
              'case_worker', 'case_manager', 'safeguarding_lead',
              'bid_manager', 'bid_signatory', 'trustee', 'applicant']));

-- Applicants are never invited. A trustee is, and signs in to the portal.
ALTER TABLE app.invitation DROP CONSTRAINT invitation_roles_check;
ALTER TABLE app.invitation ADD CONSTRAINT invitation_roles_check CHECK (
  array_ndims(roles) = 1 AND cardinality(roles) > 0
  AND app.known_role_keys(roles,
        ARRAY['tenant_admin', 'programme_manager', 'reviewer', 'due_diligence_officer',
              'data_protection_lead', 'analyst', 'payments_preparer',
              'payments_approver', 'payments_releaser',
              'funds_manager', 'funds_approver', 'activities_manager',
              'purchasing_approver', 'fundraiser', 'gift_aid_claimer',
              'volunteer_coordinator', 'recruiter', 'membership_manager',
              'case_worker', 'case_manager', 'safeguarding_lead',
              'bid_manager', 'bid_signatory', 'trustee']));

-- A funder cannot change what a trustee may do, as with an applicant.
ALTER TABLE app.tenant_role DROP CONSTRAINT tenant_role_key_not_fixed;
ALTER TABLE app.tenant_role ADD CONSTRAINT tenant_role_key_not_fixed
  CHECK (key NOT IN ('tenant_admin', 'data_protection_lead', 'applicant', 'trustee'));
