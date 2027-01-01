-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0662, down.

ALTER TABLE fundraising.gift DROP COLUMN thanks_due_since;
