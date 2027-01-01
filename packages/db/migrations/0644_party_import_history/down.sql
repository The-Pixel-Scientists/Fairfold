-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0644, down: value history no longer says which changes an import made.

ALTER TABLE party.value_history DROP COLUMN by_import;
