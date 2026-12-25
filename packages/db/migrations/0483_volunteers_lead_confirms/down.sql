-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0483, down: anybody who works with volunteers confirms hours.

ALTER TABLE volunteers.setting DROP COLUMN lead_confirms_hours;
