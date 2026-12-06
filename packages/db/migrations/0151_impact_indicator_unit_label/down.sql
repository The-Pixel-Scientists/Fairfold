-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0151, down: drop the indicators' unit labels and app_api's
-- right to set them. The words each funder chose are lost; every figure,
-- target and result stays, and reads as a plain number again.

REVOKE INSERT (unit_label), UPDATE (unit_label) ON impact.indicator FROM app_api;
ALTER TABLE impact.indicator
  DROP CONSTRAINT indicator_unit_label_unit,
  DROP COLUMN unit_label;
