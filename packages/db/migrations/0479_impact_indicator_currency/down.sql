-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0479, down: indicators of money are in pounds again. Fails while
-- any is in another currency, which is the point: its figures would be read
-- as pounds.

ALTER TABLE impact.indicator
  ADD CONSTRAINT indicator_in_pounds CHECK (currency = 'GBP');

DROP TRIGGER set_currency ON impact.indicator;
DROP FUNCTION impact.set_indicator_currency();
ALTER TABLE impact.indicator DROP COLUMN currency;
