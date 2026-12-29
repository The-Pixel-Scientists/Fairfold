-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0503, down: no link to Sage Intacct or QuickBooks Online.
-- Dropping its columns would lose what such a link holds, so this refuses,
-- before it changes anything, while there is one, ended or not. No other
-- link has a journal, a sign-in or a second contact for one payee.
-- Row-level security hides every tenant's rows from migrator, but
-- validating a check reads every row whatever the policies. Outside
-- development the rollback is a restore from backup (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE finance.accounts_link
    ADD CONSTRAINT rollback_empty CHECK (package NOT IN ('intacct', 'quickbooks'));
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0503 cannot be rolled back while there is a link to Sage Intacct or QuickBooks Online: what it holds would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;
ALTER TABLE finance.accounts_link DROP CONSTRAINT rollback_empty;

ALTER TABLE finance.accounts_record
  DROP CONSTRAINT accounts_record_put_right,
  ADD CONSTRAINT accounts_record_put_right CHECK (
    (put_right_at IS NULL) = (put_right_by IS NULL)
    AND (put_right_at IS NULL) = (put_right_for IS NULL)
    AND put_right_for IN ('gone_here', 'written_off_here', 'back_here', 'changed_here')
    AND (put_right_at IS NULL OR (status = 'sent'
      AND (file_id IS NOT NULL OR put_right_for IN ('back_here', 'changed_here')))));

REVOKE INSERT (side) ON finance.accounts_contact FROM app_worker;
ALTER TABLE finance.accounts_contact
  DROP CONSTRAINT accounts_contact_once,
  DROP COLUMN side,
  ADD CONSTRAINT accounts_contact_once UNIQUE (tenant_id, link_id, party_id);

REVOKE INSERT (code) ON finance.accounts_item FROM app_worker;
ALTER TABLE finance.accounts_item
  DROP CONSTRAINT accounts_item_kind,
  ADD CONSTRAINT accounts_item_kind CHECK (kind IN ('account', 'bank', 'category', 'option'));

REVOKE UPDATE (sealed_sign_in, sign_in_key_version, sign_in_until)
    ON finance.accounts_link FROM app_worker;
REVOKE SELECT (sign_in_as, journal_id, test_company, company_id, sign_in_key_version,
               sign_in_until, signed_in_at, signed_in_by),
       INSERT (sign_in_as, test_company),
       UPDATE (sign_in_as, journal_id, company_id, sealed_sign_in, sign_in_key_version,
               sign_in_until, signed_in_at, signed_in_by)
    ON finance.accounts_link FROM app_api;
DROP INDEX finance.accounts_link_signed_in_by;
ALTER TABLE finance.accounts_link
  DROP CONSTRAINT accounts_link_sign_in,
  DROP COLUMN sign_in_as,
  DROP COLUMN journal_id,
  DROP COLUMN test_company,
  DROP COLUMN company_id,
  DROP COLUMN sealed_sign_in,
  DROP COLUMN sign_in_key_version,
  DROP COLUMN sign_in_until,
  DROP COLUMN signed_in_at,
  DROP COLUMN signed_in_by;
