-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0505, down: remove payment services and deposits. This refuses,
-- before it changes anything, while any of its tables holds a row, a gift
-- uses a word it added or its queues hold a job. Outside development the
-- rollback is a restore from backup (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE fundraising.payment ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE fundraising.deposit ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE fundraising.payment_source ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE fundraising.gift_import ADD CONSTRAINT rollback_empty CHECK (platform IS NULL);
  ALTER TABLE fundraising.gift ADD CONSTRAINT rollback_empty CHECK (
    num_nonnulls(deposit_id, replaces_id, given_back_on) = 0
    AND gift_aid_bar IS DISTINCT FROM 'platform' AND void_reason IS DISTINCT FROM 'disputed');
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0505 cannot be rolled back while payments, deposits or connections are held: they would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
              WHERE name IN ('platform.fundraising_fan_out', 'platform.fundraising_fan_out.dead',
                             'fundraising.payment_scan', 'fundraising.payment_scan.dead',
                             'fundraising.payment_read', 'fundraising.payment_read.dead')
                AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The queues of migration 0505 hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('platform.fundraising_fan_out', 'platform.fundraising_fan_out.dead',
                'fundraising.payment_scan', 'fundraising.payment_scan.dead',
                'fundraising.payment_read', 'fundraising.payment_read.dead');
SELECT pgboss.delete_queue('platform.fundraising_fan_out');
SELECT pgboss.delete_queue('platform.fundraising_fan_out.dead');
SELECT pgboss.delete_queue('fundraising.payment_scan');
SELECT pgboss.delete_queue('fundraising.payment_scan.dead');
SELECT pgboss.delete_queue('fundraising.payment_read');
SELECT pgboss.delete_queue('fundraising.payment_read.dead');

DROP TABLE fundraising.payment;
ALTER TABLE fundraising.gift_import
  DROP CONSTRAINT rollback_empty,
  DROP CONSTRAINT gift_import_payments,
  DROP COLUMN platform,
  DROP COLUMN method_key,
  DROP COLUMN campaign_id,
  DROP COLUMN fund_id,
  DROP COLUMN claims_gift_aid;
REVOKE SELECT ON fundraising.settings, fundraising.campaign FROM app_worker;
REVOKE SELECT (award_currencies) ON app.tenant FROM app_worker;
REVOKE INSERT (tenant_id, donor_party_id, received_on, amount_minor, currency, method_key,
               reference, campaign_id, fund_id, promise_id, note, created_by, updated_by)
   ON fundraising.gift FROM app_worker;
REVOKE SELECT (void_reason) ON fundraising.gift FROM app_warehouse;
ALTER TABLE fundraising.gift
  DROP CONSTRAINT rollback_empty,
  DROP CONSTRAINT gift_given_back,
  DROP CONSTRAINT gift_replaces,
  DROP COLUMN deposit_id,
  DROP COLUMN replaces_id,
  DROP COLUMN given_back_on,
  DROP CONSTRAINT gift_gift_aid_bar,
  ADD CONSTRAINT gift_gift_aid_bar CHECK (
    gift_aid_bar IN ('payment', 'raffle', 'company', 'behalf', 'voucher', 'conditions', 'declined')),
  DROP CONSTRAINT gift_void_reason,
  ADD CONSTRAINT gift_void_reason CHECK (void_reason IN ('mistake', 'refunded', 'bounced'));
DROP TABLE fundraising.deposit;
DROP TABLE fundraising.payment_source;
DROP FUNCTION fundraising.refuse_erased_payer();
DROP FUNCTION fundraising.check_deposit_change();
DROP FUNCTION fundraising.check_payment_source_change();
