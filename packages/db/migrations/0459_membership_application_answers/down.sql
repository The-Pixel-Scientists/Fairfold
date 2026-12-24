-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0459, down: an application holds on to the form response it came
-- with again. Applications whose answers have been deleted stay without them.

ALTER TABLE membership.application
  DROP CONSTRAINT application_tenant_id_response_id_fkey,
  ADD CONSTRAINT application_tenant_id_response_id_fkey
    FOREIGN KEY (tenant_id, response_id) REFERENCES forms.response (tenant_id, id)
    ON DELETE RESTRICT;
