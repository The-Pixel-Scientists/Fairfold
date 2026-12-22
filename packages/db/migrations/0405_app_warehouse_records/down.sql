-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0405, down: the warehouse no longer reads CRM, Due Diligence,
-- Data Protection or Communications.
REVOKE SELECT ON crm.list, crm.list_member, crm.interaction, crm.relationship,
  crm.relationship_kind, crm.merge_record, assure.lookup_snapshot, assure.screening_run,
  assure.screening_match, assure.match_decision, assure.checklist, assure.checklist_response,
  assure.monitoring_visit, assure.organisation_rating, assure.organisation_income,
  privacy.rights_request, privacy.request_clock_event, privacy.breach, privacy.breach_assessment,
  privacy.dpia, privacy.processing_activity, privacy.processor, engage.mailing, engage.delivery,
  engage.story, engage.event, engage.event_attendee FROM app_warehouse;
REVOKE USAGE ON SCHEMA crm, assure, privacy, engage FROM app_warehouse;
