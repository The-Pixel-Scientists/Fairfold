-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0630, up: what a cancelled payment run held, and the name each
-- payee had when they were put in a run.
--
-- A cancelled run gives its payments back for another run, so its items go.
-- Until now nothing was left to say who had been in it, even where its
-- payment file had been saved and may have reached the bank. As an item
-- leaves a cancelled run, the database now copies it here, and the copy is
-- never changed. It is a table of its own so that nothing that reads the
-- items of live runs can take a cancelled payment for one that is going out.
-- Runs cancelled before this migration stay empty: their items are gone.
--
-- A payee can be renamed after a run is approved. The item keeps the name
-- the payee had when they were put in the run, which is what the run's
-- approvers saw. It is empty on the items of older runs. Erasing the payee
-- clears it, and that is the only change either table allows.

ALTER TABLE finance.payment_run_item
  ADD COLUMN payee_name text CONSTRAINT payment_run_item_payee_name
    CHECK (char_length(payee_name) BETWEEN 1 AND 1000);
GRANT INSERT (payee_name) ON finance.payment_run_item TO app_api;

CREATE TABLE finance.payment_run_cancelled_item (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY,
  run_id uuid NOT NULL,
  request_id uuid NOT NULL,
  bank_account_version_id uuid NOT NULL,
  payee_party_id uuid NOT NULL,
  payee_name text,
  amount_minor bigint NOT NULL
    CONSTRAINT payment_run_cancelled_item_amount CHECK (amount_minor BETWEEN 1 AND 100000000000),
  currency text NOT NULL
    CONSTRAINT payment_run_cancelled_item_currency CHECK (currency ~ '^[A-Z]{3}$'),
  new_account boolean NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, run_id, request_id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES finance.payment_run (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, request_id)
    REFERENCES finance.payment_request (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, bank_account_version_id)
    REFERENCES finance.bank_account_version (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, payee_party_id) REFERENCES party.party (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX payment_run_cancelled_item_request
  ON finance.payment_run_cancelled_item (tenant_id, request_id);
CREATE INDEX payment_run_cancelled_item_version
  ON finance.payment_run_cancelled_item (tenant_id, bank_account_version_id);
CREATE INDEX payment_run_cancelled_item_payee
  ON finance.payment_run_cancelled_item (tenant_id, payee_party_id);
SELECT app.enable_tenant_rls('finance.payment_run_cancelled_item');
SELECT app.deny_command('finance.payment_run_cancelled_item', 'DELETE');

-- Only a payment that is leaving a cancelled run is kept here, as the run held it.
CREATE FUNCTION finance.check_payment_run_cancelled_item()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  -- Another tenant's row is left to row-level security to refuse.
  IF NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() THEN
    RETURN NEW;
  END IF;
  PERFORM FROM finance.payment_run_item i
    JOIN finance.payment_run r ON r.tenant_id = i.tenant_id AND r.id = i.run_id
   WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.id AND r.status = 'cancelled'
     AND (i.run_id, i.request_id, i.bank_account_version_id, i.payee_party_id, i.payee_name,
          i.amount_minor, i.currency, i.new_account)
         IS NOT DISTINCT FROM
         (NEW.run_id, NEW.request_id, NEW.bank_account_version_id, NEW.payee_party_id,
          NEW.payee_name, NEW.amount_minor, NEW.currency, NEW.new_account);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only a payment leaving a cancelled run is kept as one it held.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_cancelled_item_held';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_payment_run_cancelled_item BEFORE INSERT
  ON finance.payment_run_cancelled_item
  FOR EACH ROW EXECUTE FUNCTION finance.check_payment_run_cancelled_item();
GRANT SELECT,
      INSERT (tenant_id, id, run_id, request_id, bank_account_version_id, payee_party_id,
              payee_name, amount_minor, currency, new_account)
   ON finance.payment_run_cancelled_item TO app_api;

-- An item leaves a draft run, or a cancelled one, which gives its request
-- back and keeps what it held.
CREATE OR REPLACE FUNCTION finance.check_payment_run_item_delete()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  run_status text;
BEGIN
  SELECT r.status INTO run_status
    FROM finance.payment_run r
   WHERE r.tenant_id = OLD.tenant_id AND r.id = OLD.run_id;
  IF run_status IS NULL OR run_status NOT IN ('draft', 'cancelled') THEN
    RAISE EXCEPTION 'Payments leave a run only while it is a draft, or once it is cancelled.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_item_draft';
  END IF;
  IF run_status = 'cancelled' THEN
    INSERT INTO finance.payment_run_cancelled_item
      (tenant_id, id, run_id, request_id, bank_account_version_id, payee_party_id, payee_name,
       amount_minor, currency, new_account)
    VALUES (OLD.tenant_id, OLD.id, OLD.run_id, OLD.request_id, OLD.bank_account_version_id,
            OLD.payee_party_id, OLD.payee_name, OLD.amount_minor, OLD.currency, OLD.new_account);
  END IF;
  RETURN OLD;
END
$function$;

-- Erasure clears an erased payee's name, and nothing else of either table changes.
CREATE FUNCTION finance.keep_run_item()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF NEW.payee_name IS NOT NULL OR NOT party.is_erased(OLD.tenant_id, OLD.payee_party_id)
     OR pg_catalog.to_jsonb(NEW) - 'payee_name' <> pg_catalog.to_jsonb(OLD) - 'payee_name' THEN
    RAISE EXCEPTION 'What a payment run holds never changes, but for the name of an erased payee.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_item_fixed';
  END IF;
  RETURN NEW;
END
$function$;
DROP POLICY deny_update ON finance.payment_run_item;
CREATE TRIGGER keep_run_item BEFORE UPDATE ON finance.payment_run_item
  FOR EACH ROW EXECUTE FUNCTION finance.keep_run_item();
CREATE TRIGGER keep_run_item BEFORE UPDATE ON finance.payment_run_cancelled_item
  FOR EACH ROW EXECUTE FUNCTION finance.keep_run_item();
GRANT SELECT ON finance.payment_run_cancelled_item TO app_worker;
GRANT UPDATE (payee_name) ON finance.payment_run_item TO app_worker;
GRANT UPDATE (payee_name) ON finance.payment_run_cancelled_item TO app_worker;
