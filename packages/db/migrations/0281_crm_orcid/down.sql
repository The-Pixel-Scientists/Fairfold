-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0281, down: no ORCID iDs. Every ORCID reference is lost.

DELETE FROM crm.external_reference WHERE system = 'orcid';
ALTER TABLE crm.external_reference
  DROP CONSTRAINT external_reference_orcid,
  DROP CONSTRAINT external_reference_system_check,
  ADD CONSTRAINT external_reference_system_check
    CHECK (system IN ('twenty', 'salesforce', 'other'));
