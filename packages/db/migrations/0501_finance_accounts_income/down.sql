-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0501, down: no income in the accounts package. The records and
-- settings it allows would break the rules it puts back, so this refuses,
-- before it changes anything, while there are any. Row-level security hides
-- every tenant's rows from migrator, but validating a check reads every row
-- whatever the policies. Outside development the rollback is a restore from
-- backup (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE finance.accounts_record
    ADD CONSTRAINT rollback_empty CHECK (
      payer_name IS NULL AND put_right_for IS DISTINCT FROM 'changed_here');
  ALTER TABLE finance.accounts_mapping
    ADD CONSTRAINT rollback_empty CHECK (income_account_code IS NULL);
  ALTER TABLE finance.accounts_link
    ADD CONSTRAINT rollback_empty CHECK (NOT 'income' = ANY (sends));
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0501 cannot be rolled back while a link sends income: what was sent would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;
ALTER TABLE finance.accounts_record DROP CONSTRAINT rollback_empty;
ALTER TABLE finance.accounts_mapping DROP CONSTRAINT rollback_empty;
ALTER TABLE finance.accounts_link DROP CONSTRAINT rollback_empty;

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
           NEW.lines, NEW.settles_id)
          IS DISTINCT FROM
          (OLD.external_id, OLD.dated, OLD.due_on, OLD.amount_minor, OLD.currency, OLD.down,
           OLD.lines, OLD.settles_id)
          OR ((NEW.status, NEW.sent_at) IS DISTINCT FROM (OLD.status, OLD.sent_at)
              AND (OLD.file_id IS NULL OR NEW.status <> 'waiting'))) THEN
    RAISE EXCEPTION 'A record that was sent keeps what was sent.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'accounts_record_sent_fixed';
  END IF;
  IF OLD.file_id IS NOT NULL
     AND (NEW.dated, NEW.due_on, NEW.amount_minor, NEW.currency, NEW.down, NEW.detail, NEW.lines)
         IS DISTINCT FROM
         (OLD.dated, OLD.due_on, OLD.amount_minor, OLD.currency, OLD.down, OLD.detail, OLD.lines)
  THEN
    RAISE EXCEPTION 'A record in a file keeps what the file says.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'accounts_record_file_fixed';
  END IF;
  RETURN NEW;
END
$function$;

ALTER TABLE finance.accounts_record
  DROP CONSTRAINT accounts_record_payer,
  DROP COLUMN payer_name,
  DROP CONSTRAINT accounts_record_kind,
  ADD CONSTRAINT accounts_record_kind CHECK (kind IN
    ('award', 'bill', 'payment', 'return', 'repayment', 'owed', 'owed_receipt')),
  DROP CONSTRAINT accounts_record_lines,
  ADD CONSTRAINT accounts_record_lines CHECK (
    jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) <= 100
    AND octet_length(lines::text) <= 65536),
  DROP CONSTRAINT accounts_record_put_right,
  ADD CONSTRAINT accounts_record_put_right CHECK (
    (put_right_at IS NULL) = (put_right_by IS NULL)
    AND (put_right_at IS NULL) = (put_right_for IS NULL)
    AND put_right_for IN ('gone_here', 'written_off_here', 'back_here')
    AND (put_right_at IS NULL OR (status = 'sent' AND file_id IS NOT NULL)));

ALTER TABLE finance.accounts_mapping
  DROP CONSTRAINT accounts_mapping_something,
  DROP COLUMN income_account_code,
  ADD CONSTRAINT accounts_mapping_something CHECK (num_nonnulls(account_code, option_id) > 0);

ALTER TABLE finance.accounts_link
  DROP COLUMN donors_name,
  DROP CONSTRAINT accounts_link_sends,
  ADD CONSTRAINT accounts_link_sends CHECK (
    cardinality(sends) <= 10 AND array_position(sends, NULL) IS NULL
    AND sends <@ ARRAY['awards', 'payments', 'returns', 'repayments', 'owed']::text[]);
