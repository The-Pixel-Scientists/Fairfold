-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0534, up: a reference keeps that whoever asked for it said they
-- had told the applicant (ADR 0117). It was asked for and kept nowhere, so
-- nobody could show it later. False where it was not needed or not said.

ALTER TABLE grants.reference ADD COLUMN applicant_told boolean NOT NULL DEFAULT false;
GRANT INSERT (applicant_told) ON grants.reference TO app_api;
