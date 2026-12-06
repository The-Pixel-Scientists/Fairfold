-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0146, down: instalments are replaced whole again, and none is
-- marked as sent to Payments. The marks are lost; the requests Payments
-- holds stay with Payments, naming instalments that no longer say so.

DROP INDEX grants.payment_requested_by;
DROP TRIGGER check_payment_change ON grants.payment;
DROP FUNCTION grants.check_payment_change();
REVOKE UPDATE (due_on, amount_minor, basis, condition, paid_on, position, requested_at,
               requested_by)
    ON grants.payment FROM app_api;
SELECT app.deny_command('grants.payment', 'UPDATE');
ALTER TABLE grants.payment
  DROP CONSTRAINT payment_position_once,
  ADD CONSTRAINT payment_position_once UNIQUE (tenant_id, application_id, position),
  DROP CONSTRAINT payment_requested_by_fkey,
  DROP CONSTRAINT payment_requested_unpaid,
  DROP CONSTRAINT payment_requested_pair,
  DROP COLUMN requested_by,
  DROP COLUMN requested_at;
