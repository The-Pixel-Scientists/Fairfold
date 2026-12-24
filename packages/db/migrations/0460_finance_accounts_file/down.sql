-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0460, down: no file for an accounts package to import. Dropping
-- its table and columns would lose what they hold, so this refuses, before
-- it changes anything, while a link is to a file. No file is made and no
-- record names one without such a link. Row-level security hides every
-- tenant's rows from migrator, but validating a check reads every row
-- whatever the policies. Outside development the rollback is a restore from
-- backup (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE finance.accounts_link
    ADD CONSTRAINT rollback_empty CHECK (package <> 'file');
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0460 cannot be rolled back while a link is to a file: what was made would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;
ALTER TABLE finance.accounts_link DROP CONSTRAINT rollback_empty;

CREATE OR REPLACE FUNCTION finance.check_accounts_record_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('waiting', 'sent') THEN
      RAISE EXCEPTION 'A record that was sent, or is on its way, stays.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'accounts_record_kept';
    END IF;
    RETURN OLD;
  END IF;
  IF (NEW.tenant_id, NEW.id, NEW.link_id, NEW.kind, NEW.source_id, NEW.turn, NEW.number,
      NEW.created_at, NEW.created_by)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.link_id, OLD.kind, OLD.source_id, OLD.turn, OLD.number,
      OLD.created_at, OLD.created_by) THEN
    RAISE EXCEPTION 'A record keeps what it is for.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'accounts_record_fixed';
  END IF;
  IF OLD.status = 'sent'
     AND (NEW.status, NEW.external_id, NEW.sent_at, NEW.dated, NEW.due_on, NEW.amount_minor,
          NEW.currency, NEW.down, NEW.lines, NEW.settles_id)
         IS DISTINCT FROM
         (OLD.status, OLD.external_id, OLD.sent_at, OLD.dated, OLD.due_on, OLD.amount_minor,
          OLD.currency, OLD.down, OLD.lines, OLD.settles_id) THEN
    RAISE EXCEPTION 'A record that was sent keeps what was sent.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'accounts_record_sent_fixed';
  END IF;
  RETURN NEW;
END
$function$;

REVOKE INSERT (file_id), UPDATE (sent_at, put_right_at, put_right_by, put_right_for)
    ON finance.accounts_record FROM app_api;
DROP INDEX finance.accounts_record_put_right_by;
DROP INDEX finance.accounts_record_file;
ALTER TABLE finance.accounts_record
  DROP CONSTRAINT accounts_record_put_right,
  DROP CONSTRAINT accounts_record_in_file,
  DROP CONSTRAINT accounts_record_sent,
  DROP COLUMN file_id,
  DROP COLUMN put_right_at,
  DROP COLUMN put_right_by,
  DROP COLUMN put_right_for,
  ADD CONSTRAINT accounts_record_sent CHECK (
    (status = 'sent') = (external_id IS NOT NULL) AND (status = 'sent') = (sent_at IS NOT NULL)
    AND (status = 'sent' OR ledger_status IS NULL)
    AND (status = 'failed') = (problem IS NOT NULL)
    AND (status = 'left_out' OR reason = '') AND (status <> 'left_out' OR reason <> '')
    AND (status = 'left_out' OR jsonb_array_length(lines) > 0));

DROP TABLE finance.accounts_file;
DROP FUNCTION finance.check_accounts_file_change();

REVOKE DELETE, INSERT (tenant_id, link_id, kind, external_id, parent_id, name, class, code)
    ON finance.accounts_item FROM app_api;
ALTER TABLE finance.accounts_item
  DROP CONSTRAINT accounts_item_code_of,
  DROP COLUMN code;

REVOKE SELECT (file_layout),
       INSERT (status, organisation_currency, file_layout),
       UPDATE (organisation_currency, file_layout, refreshed_at)
    ON finance.accounts_link FROM app_api;
ALTER TABLE finance.accounts_link
  DROP CONSTRAINT accounts_link_file,
  DROP COLUMN file_layout;
