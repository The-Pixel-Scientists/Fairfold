-- SPDX-License-Identifier: AGPL-3.0-or-later

REVOKE SELECT (address_line1, address_line2, address_town, address_country_code)
  ON party.organisation FROM app_worker;
ALTER TABLE app.warehouse_run DROP COLUMN personal_digest;
DROP TABLE app.warehouse_personal_choice;
