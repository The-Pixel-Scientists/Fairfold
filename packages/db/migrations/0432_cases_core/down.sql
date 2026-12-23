-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0432, down: remove the cases schema, in reverse order.
-- Dropping it would lose every case (switching Case Management off, by
-- contrast, keeps them), so this refuses, before it changes anything, while
-- any cases table holds a row. Row-level security hides every tenant's
-- rows from migrator, but validating a check reads every row whatever the
-- policies. Outside development the rollback for this migration is a
-- restore from backup (ADR 0003). Nothing cascades: while a later
-- migration's objects still refer to these tables, this fails and changes
-- nothing.

DO $refuse$
DECLARE
  cases_table regclass;
BEGIN
  FOR cases_table IN SELECT c.oid FROM pg_catalog.pg_class c
                           WHERE c.relnamespace = 'cases'::regnamespace
                             AND c.relkind = 'r' LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT rollback_empty CHECK (false)',
                              cases_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0432 cannot be rolled back while cases holds rows: they would be lost with the schema.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('cases.erase_due', 'cases.erase_due.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The cases.erase_due queue holds jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue WHERE name IN ('cases.erase_due', 'cases.erase_due.dead');
SELECT pgboss.delete_queue('cases.erase_due');
SELECT pgboss.delete_queue('cases.erase_due.dead');

DROP POLICY reach_case_select ON app.audit_event;
ALTER TABLE app.audit_event DROP CONSTRAINT audit_event_names_case;
DROP FUNCTION cases.breakdown(integer);
DROP FUNCTION cases.counts(integer);
DROP FUNCTION cases.erase(text, uuid);
DROP FUNCTION cases.repoint_party(uuid, uuid, boolean);
DROP FUNCTION cases.hold_back_copies(uuid, date);
DROP FUNCTION cases.hand_on_case(uuid, uuid, uuid);
DROP FUNCTION cases.unreached_cases();
DROP FUNCTION cases.look_up(text, text, date);
DROP FUNCTION cases.open_break_glass(uuid, uuid, uuid, text, bytea);

DROP TABLE cases.copy_request;
DROP TABLE cases.outcome;
DROP TABLE cases.flag;
DROP TABLE cases.document;
DROP TABLE cases.appointment;
DROP TABLE cases.contact;
DROP TABLE cases.action;
DROP TABLE cases.goal;
DROP TABLE cases.assessment;
DROP TABLE cases.case_event;
-- The functions read these tables, and their policies call the functions.
DROP POLICY reach_select ON cases.case_access;
DROP POLICY reach_insert ON cases.case_access;
DROP POLICY reach_update ON cases.case_access;
DROP POLICY reach_delete ON cases.case_access;
DROP POLICY reach_select ON cases."case";
DROP POLICY reach_insert ON cases."case";
DROP POLICY reach_update ON cases."case";
DROP POLICY reach_select ON cases.client;
DROP POLICY reach_update ON cases.client;
DROP FUNCTION cases.reached_clients(boolean);
DROP FUNCTION cases.reaches_case(uuid, boolean);
DROP FUNCTION cases.named_cases(boolean);
DROP TABLE cases.case_access;
DROP TABLE cases.taken_response;
DROP TABLE cases."case";
DROP TABLE cases.client;
DROP TABLE cases.assessment_version;
DROP TABLE cases.assessment_form;
DROP TABLE cases.service;
DROP TABLE cases.setting;
DROP FUNCTION cases.set_last_contact();
DROP FUNCTION cases.link_file();
DROP FUNCTION cases.keep_finished();
DROP FUNCTION cases.refuse_erased_person();
DROP FUNCTION cases.keep_erased();
DROP FUNCTION cases.keep_somebody();
DROP FUNCTION cases.check_new_case();
DROP FUNCTION cases.keep_published();

SET LOCAL ROLE owner_app_open_break_glass;
REVOKE EXECUTE ON FUNCTION app.open_break_glass(uuid, text, uuid, uuid, text, bytea, uuid, uuid[])
  FROM owner_cases_open_break_glass;
RESET ROLE;
SET LOCAL ROLE owner_party_is_erased;
REVOKE EXECUTE ON FUNCTION party.is_erased(uuid, uuid) FROM owner_cases_erase, owner_cases_repoint_party;
RESET ROLE;
REVOKE ALL ON app.membership, app.team, app.team_member, app.break_glass, app.retention_policy,
  app.audit_event, app.access_alert, app.file, party.person FROM
  owner_cases_named_cases,
  owner_cases_reaches_case,
  owner_cases_reached_clients,
  owner_cases_open_break_glass,
  owner_cases_look_up,
  owner_cases_unreached_cases,
  owner_cases_hand_on_case,
  owner_cases_hold_back_copies,
  owner_cases_repoint_party,
  owner_cases_erase,
  owner_cases_counts,
  owner_cases_breakdown;
REVOKE ALL ON FUNCTION app.current_tenant_id(), app.current_membership_id() FROM
  owner_cases_named_cases,
  owner_cases_reaches_case,
  owner_cases_reached_clients,
  owner_cases_open_break_glass,
  owner_cases_look_up,
  owner_cases_unreached_cases,
  owner_cases_hand_on_case,
  owner_cases_hold_back_copies,
  owner_cases_repoint_party,
  owner_cases_erase,
  owner_cases_counts,
  owner_cases_breakdown;
REVOKE ALL ON SCHEMA app, party FROM
  owner_cases_named_cases,
  owner_cases_reaches_case,
  owner_cases_reached_clients,
  owner_cases_open_break_glass,
  owner_cases_look_up,
  owner_cases_unreached_cases,
  owner_cases_hand_on_case,
  owner_cases_hold_back_copies,
  owner_cases_repoint_party,
  owner_cases_erase,
  owner_cases_counts,
  owner_cases_breakdown;
DROP SCHEMA cases;
