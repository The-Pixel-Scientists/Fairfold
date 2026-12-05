-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0115, down: take back the export's reads of crm and forms. The
-- worker's earlier crm rights (0063) and the forms erasure (0079) stay.

REVOKE SELECT (tenant_id, id, list_id, party_id, added_by, created_at, updated_at)
   ON crm.list_member FROM app_worker;
REVOKE SELECT (tenant_id, id, party_id, kind, occurred_at, source_module, source_entity_type,
              source_entity_id, recorded_by, created_at, updated_at, summary)
   ON crm.interaction FROM app_worker;
REVOKE SELECT (tenant_id, id, kind, action, loser_id, survivor_id, repointed_counts,
              preview_hash, merged_by, merged_at)
   ON crm.merge_record FROM app_worker;
REVOKE SELECT (tenant_id, id, kind, party_id, other_party_id, reason, created_at, updated_at,
              created_by, updated_by)
   ON crm.duplicate_dismissal FROM app_worker;
REVOKE SELECT (tenant_id, id, party_id, system, added_by, created_at, updated_at, external_id,
              url)
   ON crm.external_reference FROM app_worker;

REVOKE SELECT (tenant_id, id, form_id, form_version_id, route, respondent_person_id, status,
              submitted_at, retain_until, spam_reason, spam_marked_by, spam_marked_at,
              created_at, created_by, updated_at, updated_by, answers)
   ON forms.response FROM app_worker;
REVOKE SELECT (tenant_id, id, definition) ON forms.form_version FROM app_worker;
