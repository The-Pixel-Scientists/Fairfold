-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0190, down: drop the tenant's own wording and default stages,
-- and app_api's right to set them. Every tenant goes back to the shipped
-- words and stages; rounds already made keep their stages.

REVOKE UPDATE (wording, default_stages) ON app.tenant FROM app_api;
ALTER TABLE app.tenant
  DROP COLUMN default_stages,
  DROP COLUMN wording;
