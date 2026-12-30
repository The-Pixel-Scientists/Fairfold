-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0506, down: no receipts. This refuses, before it changes
-- anything, while any receipt has been written: without its mark it would
-- read as a thank-you. Outside development the rollback is a restore from
-- backup (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE fundraising.letter ADD CONSTRAINT rollback_empty CHECK (receipt_for IS NULL);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0506 cannot be rolled back while receipts are held: they would read as thank-yous.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP POLICY letter_worker_receipts ON fundraising.letter;
REVOKE INSERT (tenant_id, donor_party_id, way, template_key, person_id, subject, body, status,
               sent_on, created_by)
   ON fundraising.letter FROM app_worker;
REVOKE INSERT (tenant_id, letter_id, gift_id) ON fundraising.letter_gift FROM app_worker;
ALTER TABLE fundraising.letter
  DROP CONSTRAINT rollback_empty,
  DROP COLUMN receipt_for,
  DROP COLUMN thanks;
ALTER TABLE fundraising.gift_import DROP COLUMN receipts;
ALTER TABLE fundraising.payment_source DROP COLUMN receipts;
ALTER TABLE fundraising.settings DROP COLUMN receipts;
