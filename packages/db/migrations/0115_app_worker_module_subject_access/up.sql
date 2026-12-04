-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0115, up: what the subject access export job (ADR 0027) reads as
-- app_worker for crm and forms (B17-03). It reads exactly the columns that
-- `crmSubjectData` (modules/crm/src/server/subject-data.ts) and
-- `formsSubjectData` (apps/api/src/modules/forms-subject.ts) list, and each
-- pinned form definition with its version's tenant and id, which the
-- cross-tenant test reads as every role with a grant. SELECT only, on the
-- named columns: row-level security keeps the reads to the job's tenant, and
-- the worker gains no write. crm.import_row is already readable (0063), and
-- a response's anonymous hashes stay unreadable.

GRANT SELECT (tenant_id, id, list_id, party_id, added_by, created_at, updated_at)
   ON crm.list_member TO app_worker;
GRANT SELECT (tenant_id, id, party_id, kind, occurred_at, source_module, source_entity_type,
              source_entity_id, recorded_by, created_at, updated_at, summary)
   ON crm.interaction TO app_worker;
GRANT SELECT (tenant_id, id, kind, action, loser_id, survivor_id, repointed_counts,
              preview_hash, merged_by, merged_at)
   ON crm.merge_record TO app_worker;
GRANT SELECT (tenant_id, id, kind, party_id, other_party_id, reason, created_at, updated_at,
              created_by, updated_by)
   ON crm.duplicate_dismissal TO app_worker;
GRANT SELECT (tenant_id, id, party_id, system, added_by, created_at, updated_at, external_id,
              url)
   ON crm.external_reference TO app_worker;

GRANT SELECT (tenant_id, id, form_id, form_version_id, route, respondent_person_id, status,
              submitted_at, retain_until, spam_reason, spam_marked_by, spam_marked_at,
              created_at, created_by, updated_at, updated_by, answers)
   ON forms.response TO app_worker;
GRANT SELECT (tenant_id, id, definition) ON forms.form_version TO app_worker;
