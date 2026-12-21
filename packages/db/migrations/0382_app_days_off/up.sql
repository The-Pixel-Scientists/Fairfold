-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0382, up: a funder's days off.
--
-- Bank holidays and any other day the organisation is closed, as calendar
-- dates in the tenant's own time zone. A deadline counted in working days
-- moves past them as it moves past a weekend: today that is the data
-- protection request clock, which until now knew weekends only. The funder
-- keeps the list itself, so no country's holidays are built in. At most
-- 400 dates, listed once each; the API keeps them in date order.

ALTER TABLE app.tenant
  ADD COLUMN days_off date[] NOT NULL DEFAULT '{}'
    CONSTRAINT tenant_days_off CHECK (
      cardinality(days_off) <= 400
      AND array_position(days_off, NULL) IS NULL);
GRANT UPDATE (days_off) ON app.tenant TO app_api;
