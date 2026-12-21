-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0383, down: delegated authority with no end date again.

REVOKE INSERT (ends_on), UPDATE (ends_on) ON governance.delegation_rule FROM app_api;

ALTER TABLE governance.delegation_rule DROP COLUMN ends_on;
