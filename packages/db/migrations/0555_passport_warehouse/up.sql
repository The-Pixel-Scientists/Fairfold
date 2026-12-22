-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0555, up: Organisation Profile feeds the warehouse (#364).
-- app_warehouse reads the columns its data contract sends, the ones those
-- are chosen or counted by, and the tenant id each table's row-level
-- security checks. The profile itself, its people, extra answers and bank
-- evidence, a document's title and file, what was shared, what came back,
-- the code of a request and why a share was refused are not granted at all.
GRANT USAGE ON SCHEMA passport TO app_warehouse;

GRANT SELECT (tenant_id, id, name, needed) ON passport.document_kind TO app_warehouse;
GRANT SELECT (tenant_id, id, kind_id, created_at, archived_at) ON passport.document TO app_warehouse;
GRANT SELECT (tenant_id, id, document_id, number, approved_on, expires_on)
  ON passport.document_version TO app_warehouse;
GRANT SELECT (tenant_id, id, ended_on, currency, income_minor, spending_minor, reserves_minor,
              employees, volunteers, accounts_checked)
  ON passport.profile_year TO app_warehouse;
GRANT SELECT (tenant_id, id, funder_name) ON passport.funder_connection TO app_warehouse;
GRANT SELECT (tenant_id, id, connection_id, purpose, status, opened_at, closes_on, decided_at)
  ON passport.share TO app_warehouse;
GRANT SELECT (tenant_id, id, share_id, document_id) ON passport.share_document TO app_warehouse;
GRANT SELECT (tenant_id, id, organisation_id, application_id, purpose, status, created_at, closes_on,
              opened_at, answered_at)
  ON passport.profile_request TO app_warehouse;
