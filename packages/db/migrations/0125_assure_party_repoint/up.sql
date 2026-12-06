-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0125, up: app_api may re-point assure's working references in a
-- merge (ADR 0025): a visit's organisation and an attendee's person.
-- Each gets a column grant, as grants' did (0116): row-level security keeps
-- every write to the transaction's tenant, and each key's composite foreign
-- key refuses a party of another tenant. Records of what happened keep the
-- parties they were written with: lookup_snapshot, lookup_officer,
-- screening_run, screening_match and match_decision gain nothing here.
--
-- A duplicate flag's parties never move. Its id is derived from its two
-- parties, in order, and its signal (modules/assure/src/server/duplicates/
-- flags.ts), and the server finds and raises a flag by that id, so a moved
-- flag would keep an id its new pair does not derive: the pair's flag would
-- then never be raised or dismissable again, or be kept twice in reverse
-- order. Instead a merge closes every open flag naming the loser, as a
-- dismissal with the reason 'merged', by the merging member, through the
-- dismissal columns app_api already holds (0110). The next listing raises
-- any flag still between the survivor and another party under its own id.
-- The flag's trigger stays as in 0110: it keeps its parties, signal and
-- author, and is dismissed once.

ALTER TABLE assure.duplicate_flag
  DROP CONSTRAINT duplicate_flag_dismiss_reason_check,
  ADD CONSTRAINT duplicate_flag_dismiss_reason_check CHECK (dismiss_reason IN (
    'different_organisation', 'different_person', 'related_but_separate', 'duplicate_allowed',
    'merged'));

-- 0057 denied every app role an update of an attendee; app_api's column
-- grant below is now its only update.
DROP POLICY deny_update ON assure.visit_attendee;

GRANT UPDATE (organisation_id) ON assure.monitoring_visit TO app_api;
GRANT UPDATE (person_id) ON assure.visit_attendee TO app_api;
