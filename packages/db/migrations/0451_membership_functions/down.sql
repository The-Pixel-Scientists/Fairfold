-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0451, down: remove the directory and Membership's functions, in reverse order.
-- The owner roles stay: the roles script, not a migration, creates and
-- removes roles. It refuses, before it changes anything, while any of its tables holds a row,
-- as migration 0163's does and for its reasons.

DO $refuse$
DECLARE
  own_table regclass;
BEGIN
  FOREACH own_table IN ARRAY ARRAY[
    'membership.directory_entry']::regclass[] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT rollback_empty CHECK (false)',
                              own_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0451 cannot be rolled back while membership holds rows: they would be lost with their tables.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP FUNCTION membership.erase_evidence(uuid);
DROP FUNCTION membership.public_grades(text);
DROP FUNCTION membership.public_directory(text, text, uuid, text, uuid, integer);
DROP FUNCTION membership.directory_page(uuid, text, uuid, text, uuid, integer, boolean);
DROP POLICY public_directory_select ON app.tenant;
DROP POLICY public_directory_select ON app.tenant_module;
DROP POLICY public_directory_select ON party.person;
DROP POLICY public_directory_select ON party.organisation;
DROP POLICY public_directory_select ON membership.setting;
DROP POLICY public_directory_select ON membership.member;
DROP POLICY public_directory_select ON membership.grade;
DROP POLICY public_directory_select ON membership.list_item;
DROP POLICY public_directory_select ON membership.term;
DROP POLICY public_directory_select ON membership.directory_entry;
DROP POLICY public_grades_select ON app.tenant;
DROP POLICY public_grades_select ON app.tenant_module;
DROP POLICY public_grades_select ON membership.setting;
DROP POLICY public_grades_select ON membership.grade;
REVOKE SELECT (id, slug, status, timezone) ON app.tenant FROM owner_membership_public_directory;
REVOKE SELECT (tenant_id, module, enabled) ON app.tenant_module FROM
  owner_membership_public_directory;
REVOKE SELECT (tenant_id, id, given_name, family_name, email) ON party.person FROM
  owner_membership_public_directory;
REVOKE SELECT (tenant_id, id, name) ON party.organisation FROM owner_membership_public_directory;
REVOKE SELECT (tenant_id, directory, grace_days) ON membership.setting FROM
  owner_membership_public_directory;
REVOKE SELECT (tenant_id, id, person_id, organisation_id, status, grade_id, returned_on)
  ON membership.member FROM owner_membership_public_directory;
REVOKE SELECT (tenant_id, id, name, post_nominals) ON membership.grade FROM
  owner_membership_public_directory;
REVOKE SELECT (tenant_id, id, name, position) ON membership.list_item FROM
  owner_membership_public_directory;
REVOKE SELECT (tenant_id, member_id, starts_on, ends_on) ON membership.term FROM
  owner_membership_public_directory;
REVOKE SELECT (tenant_id, member_id, shown, for_anyone, about, place, link, show_email, interest_ids)
  ON membership.directory_entry FROM owner_membership_public_directory;
REVOKE SELECT (id, slug, status) ON app.tenant FROM owner_membership_public_grades;
REVOKE SELECT (tenant_id, module, enabled) ON app.tenant_module FROM
  owner_membership_public_grades;
REVOKE SELECT (tenant_id, currency, intro, directory) ON membership.setting FROM
  owner_membership_public_grades;
REVOKE SELECT (tenant_id, id, name, who, summary, criteria, post_nominals, price_minor,
  joining_minor, months, open, position, archived_at) ON membership.grade FROM
  owner_membership_public_grades;
REVOKE EXECUTE ON FUNCTION app.current_tenant_id(), app.release_file(uuid) FROM
  owner_membership_erase_evidence;
SET LOCAL ROLE owner_party_is_erased;
REVOKE EXECUTE ON FUNCTION party.is_erased(uuid, uuid) FROM owner_membership_erase_evidence;
RESET ROLE;
REVOKE SELECT (tenant_id, id, person_id, organisation_id) ON membership.member FROM
  owner_membership_erase_evidence;
REVOKE SELECT (tenant_id, member_id, file_id), DELETE ON membership.evidence FROM
  owner_membership_erase_evidence;
REVOKE SELECT (tenant_id, id, released_at), UPDATE (released_at) ON app.file FROM
  owner_membership_erase_evidence;
REVOKE USAGE ON SCHEMA app, party, membership FROM owner_membership_public_directory;
REVOKE USAGE ON SCHEMA app, membership FROM owner_membership_public_grades;
REVOKE USAGE ON SCHEMA app, party, membership FROM owner_membership_erase_evidence;

DROP TABLE membership.directory_entry;
