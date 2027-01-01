-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0598, down: anybody who works with volunteers moves anybody on.

ALTER TABLE volunteers.setting DROP COLUMN own_moves;
