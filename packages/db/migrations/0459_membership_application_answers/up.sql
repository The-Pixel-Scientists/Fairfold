-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0459: a form response that reaches the end of its retention
-- period can be deleted while a membership application still names it. The
-- application stays, without the answers, as an involvement in Volunteers
-- (0410) and a candidate in Recruitment (0426) do. Until now the delete was
-- refused, and with it every other deletion the retention sweep makes for
-- that organisation.

ALTER TABLE membership.application
  DROP CONSTRAINT application_tenant_id_response_id_fkey,
  ADD CONSTRAINT application_tenant_id_response_id_fkey
    FOREIGN KEY (tenant_id, response_id) REFERENCES forms.response (tenant_id, id)
    ON DELETE SET NULL (response_id);
