-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0506, up: a receipt goes to the donor when a payment becomes a
-- gift (ADR 0104). It is a letter like any other, sent by the same job. A
-- letter says whose receipt it is, where it is one, and whether it counts as
-- the thank-you.
--
-- - fundraising.settings.receipts: the wording a receipt uses, and whether
--   it thanks the donor as well.
-- - fundraising.payment_source.receipts and fundraising.gift_import.receipts:
--   whether gifts from there get one. Nothing does until somebody says so.
--
-- app_worker writes receipts for the payments it records by itself.

ALTER TABLE fundraising.settings
  ADD COLUMN receipts jsonb NOT NULL DEFAULT '{"templateKey": null, "thanks": false}'
    CONSTRAINT settings_receipts CHECK (
      jsonb_typeof(receipts) = 'object' AND octet_length(receipts::text) <= 1024);
GRANT INSERT (receipts), UPDATE (receipts) ON fundraising.settings TO app_api;

ALTER TABLE fundraising.payment_source ADD COLUMN receipts boolean NOT NULL DEFAULT false;
GRANT SELECT (receipts), INSERT (receipts), UPDATE (receipts)
   ON fundraising.payment_source TO app_api;

ALTER TABLE fundraising.gift_import
  ADD COLUMN receipts boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT gift_import_receipts CHECK (platform IS NOT NULL OR NOT receipts);
GRANT INSERT (receipts) ON fundraising.gift_import TO app_api;

-- A gift has one receipt at most, whatever came of the email.
ALTER TABLE fundraising.letter
  ADD COLUMN receipt_for uuid,
  ADD COLUMN thanks boolean NOT NULL DEFAULT true,
  ADD CONSTRAINT letter_receipt CHECK (receipt_for IS NULL OR way = 'email'),
  ADD CONSTRAINT letter_thanks CHECK (thanks OR receipt_for IS NOT NULL),
  ADD CONSTRAINT letter_receipt_once UNIQUE (tenant_id, receipt_for),
  ADD FOREIGN KEY (tenant_id, receipt_for) REFERENCES fundraising.gift (tenant_id, id)
    ON DELETE RESTRICT;
GRANT INSERT (receipt_for, thanks) ON fundraising.letter TO app_api;
GRANT INSERT (tenant_id, donor_party_id, way, template_key, person_id, subject, body, status,
              sent_on, created_by, receipt_for, thanks)
   ON fundraising.letter TO app_worker;
GRANT INSERT (tenant_id, letter_id, gift_id) ON fundraising.letter_gift TO app_worker;
-- The job writes receipts still to be emailed, and no other letter.
CREATE POLICY letter_worker_receipts ON fundraising.letter AS RESTRICTIVE FOR INSERT TO app_worker
  WITH CHECK (receipt_for IS NOT NULL AND status = 'waiting');
