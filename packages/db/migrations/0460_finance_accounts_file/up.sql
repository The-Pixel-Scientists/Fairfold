-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0460, up: a file any accounts package can import (ADR 0088). It
-- is one more package for the link (0424) that asks nothing of anybody's
-- API: the organisation enters its own account codes, a member makes a file
-- of what is ready, imports it, and says that it went in.
--
-- - finance.accounts_link gains the layout of the file, for that package
--   alone, and its currency and codes are then the web server's to write.
-- - finance.accounts_item gains the code of a category's option, which two
--   categories may share where the package's own ids never do.
-- - finance.accounts_file: one file made, with what it came to. Its records
--   are finance.accounts_record rows that name it.
-- - finance.accounts_record: a record in a file waits until a member says it
--   was imported, may wait again if that was a mistake, and goes back on the
--   list to send if the file is taken back. A difference that nobody can
--   read back from the package is put right by a member saying so.

ALTER TABLE finance.accounts_link
  ADD COLUMN file_layout jsonb
    CONSTRAINT accounts_link_file_layout CHECK (
      jsonb_typeof(file_layout) = 'object' AND octet_length(file_layout::text) <= 16384),
  ADD CONSTRAINT accounts_link_file CHECK ((package = 'file') = (file_layout IS NOT NULL));
GRANT SELECT (file_layout),
      INSERT (status, organisation_currency, file_layout),
      UPDATE (organisation_currency, file_layout, refreshed_at)
   ON finance.accounts_link TO app_api;

ALTER TABLE finance.accounts_item
  ADD COLUMN code text
    CONSTRAINT accounts_item_code CHECK (code ~ '^[A-Za-z0-9 ._:/#-]{1,100}$'),
  ADD CONSTRAINT accounts_item_code_of CHECK (code IS NULL OR kind = 'option');
GRANT DELETE, INSERT (tenant_id, link_id, kind, external_id, parent_id, name, class, code)
   ON finance.accounts_item TO app_api;

CREATE TABLE finance.accounts_file (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id uuid NOT NULL,
  -- Counted from 1 for each link, so people can say which one they mean.
  number integer NOT NULL
    CONSTRAINT accounts_file_number CHECK (number BETWEEN 1 AND 1000000),
  status text NOT NULL DEFAULT 'made'
    CONSTRAINT accounts_file_status CHECK (status IN ('made', 'imported', 'taken_back')),
  -- What it held when it was made, which is still said once it is taken back.
  records integer NOT NULL CONSTRAINT accounts_file_records CHECK (records BETWEEN 1 AND 10000),
  -- The debits, which the credits come to as well.
  total_minor bigint NOT NULL
    CONSTRAINT accounts_file_total CHECK (total_minor BETWEEN 1 AND 1000000000000000),
  currency text NOT NULL CONSTRAINT accounts_file_currency CHECK (currency ~ '^[A-Z]{3}$'),
  first_on date NOT NULL,
  last_on date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  -- When it was last said to be imported or taken back, and by whom.
  settled_at timestamptz,
  settled_by uuid,
  UNIQUE (tenant_id, id),
  -- A record names its file and the file's link together, so they agree.
  UNIQUE (tenant_id, link_id, id),
  CONSTRAINT accounts_file_once UNIQUE (tenant_id, link_id, number),
  CONSTRAINT accounts_file_dates CHECK (first_on <= last_on),
  CONSTRAINT accounts_file_settled CHECK (
    (status = 'made') = (settled_at IS NULL) AND (settled_at IS NULL) = (settled_by IS NULL)),
  FOREIGN KEY (tenant_id, link_id) REFERENCES finance.accounts_link (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, settled_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX accounts_file_created_by ON finance.accounts_file (tenant_id, created_by);
CREATE INDEX accounts_file_settled_by ON finance.accounts_file (tenant_id, settled_by)
  WHERE settled_by IS NOT NULL;
SELECT app.enable_tenant_rls('finance.accounts_file');
SELECT app.deny_command('finance.accounts_file', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON finance.accounts_file
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();

-- A file keeps what it held, and one that was taken back is finished with.
CREATE FUNCTION finance.check_accounts_file_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF (NEW.tenant_id, NEW.id, NEW.link_id, NEW.number, NEW.records, NEW.total_minor, NEW.currency,
      NEW.first_on, NEW.last_on, NEW.created_at, NEW.created_by)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.link_id, OLD.number, OLD.records, OLD.total_minor, OLD.currency,
      OLD.first_on, OLD.last_on, OLD.created_at, OLD.created_by) THEN
    RAISE EXCEPTION 'A file keeps what it held.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'accounts_file_fixed';
  END IF;
  IF OLD.status = 'taken_back' OR (OLD.status = 'imported' AND NEW.status = 'taken_back') THEN
    RAISE EXCEPTION 'A file that was taken back stays so, and one that was imported is not taken back.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'accounts_file_order';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_accounts_file_change BEFORE UPDATE ON finance.accounts_file
  FOR EACH ROW EXECUTE FUNCTION finance.check_accounts_file_change();
GRANT SELECT,
      INSERT (tenant_id, link_id, number, records, total_minor, currency, first_on, last_on,
              created_by),
      UPDATE (status, settled_at, settled_by)
   ON finance.accounts_file TO app_api;

ALTER TABLE finance.accounts_record
  ADD COLUMN file_id uuid,
  -- When a member said that a difference was put right in the accounts, and
  -- which: it can stand here again after its return is undone, say.
  ADD COLUMN put_right_at timestamptz,
  ADD COLUMN put_right_by uuid,
  ADD COLUMN put_right_for text,
  ADD FOREIGN KEY (tenant_id, link_id, file_id)
    REFERENCES finance.accounts_file (tenant_id, link_id, id) ON DELETE RESTRICT,
  ADD FOREIGN KEY (tenant_id, put_right_by)
    REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT accounts_record_put_right CHECK (
    (put_right_at IS NULL) = (put_right_by IS NULL)
    AND (put_right_at IS NULL) = (put_right_for IS NULL)
    AND put_right_for IN ('gone_here', 'written_off_here', 'back_here')
    AND (put_right_at IS NULL OR (status = 'sent' AND file_id IS NOT NULL))),
  ADD CONSTRAINT accounts_record_in_file CHECK (
    file_id IS NULL OR (status IN ('waiting', 'sent') AND external_id IS NULL)),
  DROP CONSTRAINT accounts_record_sent,
  ADD CONSTRAINT accounts_record_sent CHECK (
    (status = 'sent') = (sent_at IS NOT NULL)
    AND (status = 'sent' OR external_id IS NULL)
    AND (status <> 'sent' OR file_id IS NOT NULL OR external_id IS NOT NULL)
    AND (status = 'sent' OR ledger_status IS NULL)
    AND (status = 'failed') = (problem IS NOT NULL)
    AND (status = 'left_out' OR reason = '') AND (status <> 'left_out' OR reason <> '')
    AND (status = 'left_out' OR jsonb_array_length(lines) > 0));
CREATE INDEX accounts_record_file ON finance.accounts_record (tenant_id, link_id, file_id)
  WHERE file_id IS NOT NULL;
CREATE INDEX accounts_record_put_right_by ON finance.accounts_record (tenant_id, put_right_by)
  WHERE put_right_by IS NOT NULL;
GRANT INSERT (file_id), UPDATE (sent_at, put_right_at, put_right_by, put_right_for)
   ON finance.accounts_record TO app_api;

-- As 0424 has it, and for a record in a file: it goes back on the list to
-- send while it waits, and waits again if it was not imported after all.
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
