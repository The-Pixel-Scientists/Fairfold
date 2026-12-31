-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0598, up: staff who volunteer leave their own applications and
-- roles to a colleague. An administrator of a small team may let them see to
-- their own.

ALTER TABLE volunteers.setting
  ADD COLUMN own_moves boolean NOT NULL DEFAULT false;
GRANT INSERT (own_moves), UPDATE (own_moves) ON volunteers.setting TO app_api;
