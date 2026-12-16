-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0291, down: back to pounds only. Fails while any amount is in
-- another currency, which is the point.

DROP TRIGGER check_run_currency ON finance.payment_run_item;
DROP FUNCTION finance.check_run_currency();
ALTER TABLE finance.payment_run DROP COLUMN currency;

DROP TRIGGER fill_payment_request_base ON finance.payment_request;
DROP FUNCTION finance.fill_payment_request_base();
DROP TRIGGER keep_payment_request_base ON finance.payment_request;
DROP FUNCTION finance.keep_payment_request_base();
ALTER TABLE finance.payment_request
  DROP CONSTRAINT payment_request_in_base,
  DROP COLUMN base_amount_minor,
  DROP COLUMN rate,
  DROP COLUMN base_currency;

DROP TRIGGER keep_round_currency ON grants.round;
DROP FUNCTION grants.keep_round_currency();
DROP TRIGGER check_decision_currency ON grants.decision;
DROP FUNCTION grants.check_decision_currency();

REVOKE INSERT (currency), UPDATE (currency) ON governance.delegation_rule FROM app_api;
ALTER TABLE governance.delegation_rule DROP CONSTRAINT delegation_rule_currency_check,
  ADD CONSTRAINT delegation_rule_currency_check CHECK (currency = 'GBP');
ALTER TABLE finance.payment_run_item DROP CONSTRAINT payment_run_item_currency_check,
  ADD CONSTRAINT payment_run_item_currency_check CHECK (currency IN ('GBP'));
ALTER TABLE finance.payment_request DROP CONSTRAINT payment_request_currency_check,
  ADD CONSTRAINT payment_request_currency_check CHECK (currency IN ('GBP'));
ALTER TABLE grants.decision DROP CONSTRAINT decision_currency_check,
  ADD CONSTRAINT decision_currency_check CHECK (currency = 'GBP');
REVOKE UPDATE (currency) ON grants.round FROM app_api;
ALTER TABLE grants.round DROP CONSTRAINT round_currency_check,
  ADD CONSTRAINT round_currency_check CHECK (currency = 'GBP');

DROP TABLE app.exchange_rate;

REVOKE UPDATE (base_currency, award_currencies) ON app.tenant FROM app_api;
ALTER TABLE app.tenant DROP COLUMN award_currencies, DROP COLUMN base_currency;
