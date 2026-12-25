-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0483, up: an organisation may ask that whoever looks after a role
-- confirms its hours. Until now anybody who works with volunteers could, and
-- they still can until somebody turns this on.

ALTER TABLE volunteers.setting
  ADD COLUMN lead_confirms_hours boolean NOT NULL DEFAULT false;
GRANT INSERT (lead_confirms_hours), UPDATE (lead_confirms_hours) ON volunteers.setting TO app_api;
