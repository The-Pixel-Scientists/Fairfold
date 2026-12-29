-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0501, up: donations, payment fees and Gift Aid in the accounts
-- package (ADR 0102). Each sum that reached the bank becomes a record of
-- the link (0424, 0460), with its parts coded to the accounts they go to.
--
-- - finance.accounts_link may send `income`, and holds the name donors go
--   by in the accounts, because the package is never told who gave.
-- - finance.accounts_mapping gains the account a fund's income goes to,
--   which is not the one its costs go to.
-- - finance.accounts_record gains three kinds: money in, money given back,
--   and money in and out that came to nothing at the bank. Such a record
--   names whom the accounts show it from, and never a person. A gift can be
--   corrected after it was sent, so a record of any package can now be
--   marked as put right.

ALTER TABLE finance.accounts_link
  DROP CONSTRAINT accounts_link_sends,
  ADD CONSTRAINT accounts_link_sends CHECK (
    cardinality(sends) <= 10 AND array_position(sends, NULL) IS NULL
    AND sends <@ ARRAY['awards', 'payments', 'returns', 'repayments', 'owed', 'income']::text[]),
  ADD COLUMN donors_name text NOT NULL DEFAULT 'Donations'
    CONSTRAINT accounts_link_donors_length CHECK (char_length(donors_name) BETWEEN 1 AND 200)
    CONSTRAINT accounts_link_donors_text CHECK (donors_name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$');
GRANT SELECT (donors_name), INSERT (donors_name), UPDATE (donors_name)
   ON finance.accounts_link TO app_api;

ALTER TABLE finance.accounts_mapping
  ADD COLUMN income_account_code text
    CONSTRAINT accounts_mapping_income CHECK (income_account_code ~ '^[A-Za-z0-9 ._:/#-]{1,100}$'),
  ADD CONSTRAINT accounts_mapping_income_of CHECK (
    income_account_code IS NULL OR subject = 'fund'),
  DROP CONSTRAINT accounts_mapping_something,
  ADD CONSTRAINT accounts_mapping_something CHECK (
    num_nonnulls(account_code, income_account_code, option_id) > 0);
GRANT INSERT (income_account_code), UPDATE (income_account_code)
   ON finance.accounts_mapping TO app_api;

ALTER TABLE finance.accounts_record
  DROP CONSTRAINT accounts_record_kind,
  ADD CONSTRAINT accounts_record_kind CHECK (kind IN
    ('award', 'bill', 'payment', 'return', 'repayment', 'owed', 'owed_receipt',
     'income', 'income_back', 'income_even')),
  ADD COLUMN payer_name text
    CONSTRAINT accounts_record_payer_length CHECK (char_length(payer_name) BETWEEN 1 AND 200)
    CONSTRAINT accounts_record_payer_text CHECK (payer_name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  ADD CONSTRAINT accounts_record_payer CHECK (
    (kind IN ('income', 'income_back', 'income_even')) = (payer_name IS NOT NULL)
    AND (payer_name IS NULL OR party_id IS NULL)),
  -- One sum can hold money for many funds.
  DROP CONSTRAINT accounts_record_lines,
  ADD CONSTRAINT accounts_record_lines CHECK (
    jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) <= 1000
    AND octet_length(lines::text) <= 1048576),
  DROP CONSTRAINT accounts_record_put_right,
  ADD CONSTRAINT accounts_record_put_right CHECK (
    (put_right_at IS NULL) = (put_right_by IS NULL)
    AND (put_right_at IS NULL) = (put_right_for IS NULL)
    AND put_right_for IN ('gone_here', 'written_off_here', 'back_here', 'changed_here')
    AND (put_right_at IS NULL OR (status = 'sent'
      AND (file_id IS NOT NULL OR put_right_for IN ('back_here', 'changed_here')))));
GRANT INSERT (payer_name), UPDATE (payer_name) ON finance.accounts_record TO app_api;

-- As 0460 has it, and the name a record goes under stays with what was sent.
CREATE OR REPLACE FUNCTION finance.check_accounts_record_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'sent' OR (OLD.status = 'waiting' AND OLD.file_id IS NULL) THEN
      RAISE EXCEPTION 'A record that was sent, or is on its way, stays.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'accounts_record_kept';
    END IF;
    RETURN OLD;
  END IF;
  IF (NEW.tenant_id, NEW.id, NEW.link_id, NEW.kind, NEW.source_id, NEW.turn, NEW.number,
      NEW.file_id, NEW.created_at, NEW.created_by)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.link_id, OLD.kind, OLD.source_id, OLD.turn, OLD.number,
      OLD.file_id, OLD.created_at, OLD.created_by) THEN
    RAISE EXCEPTION 'A record keeps what it is for.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'accounts_record_fixed';
  END IF;
  IF OLD.status = 'sent'
     AND ((NEW.external_id, NEW.dated, NEW.due_on, NEW.amount_minor, NEW.currency, NEW.down,
           NEW.lines, NEW.settles_id, NEW.payer_name)
          IS DISTINCT FROM
          (OLD.external_id, OLD.dated, OLD.due_on, OLD.amount_minor, OLD.currency, OLD.down,
           OLD.lines, OLD.settles_id, OLD.payer_name)
          OR ((NEW.status, NEW.sent_at) IS DISTINCT FROM (OLD.status, OLD.sent_at)
              AND (OLD.file_id IS NULL OR NEW.status <> 'waiting'))) THEN
    RAISE EXCEPTION 'A record that was sent keeps what was sent.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'accounts_record_sent_fixed';
  END IF;
  IF OLD.file_id IS NOT NULL
     AND (NEW.dated, NEW.due_on, NEW.amount_minor, NEW.currency, NEW.down, NEW.detail, NEW.lines,
          NEW.payer_name)
         IS DISTINCT FROM
         (OLD.dated, OLD.due_on, OLD.amount_minor, OLD.currency, OLD.down, OLD.detail, OLD.lines,
          OLD.payer_name)
  THEN
    RAISE EXCEPTION 'A record in a file keeps what the file says.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'accounts_record_file_fixed';
  END IF;
  RETURN NEW;
END
$function$;
