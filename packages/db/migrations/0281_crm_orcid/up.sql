-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0281, up: a person's ORCID iD (#216). It is kept as an external
-- reference with the system 'orcid', so it moves with a merge and is erased
-- with the person by crm.erase_subject, as every external reference is. The
-- CRM contract checks the iD's form and check digit; the table takes it as
-- 0000-0002-1825-0097, the form ORCID writes, and an iD is held once per
-- funder, as every system's ids are.

ALTER TABLE crm.external_reference
  DROP CONSTRAINT external_reference_system_check,
  ADD CONSTRAINT external_reference_system_check
    CHECK (system IN ('twenty', 'salesforce', 'other', 'orcid')),
  ADD CONSTRAINT external_reference_orcid
    CHECK (system <> 'orcid' OR external_id ~ '^[0-9]{4}-[0-9]{4}-[0-9]{4}-[0-9]{3}[0-9X]$'
           OR external_id LIKE 'erased:%');
