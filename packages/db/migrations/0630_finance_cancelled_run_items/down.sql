-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0630, down: a cancelled run keeps nothing of what it held, and
-- no item keeps its payee's name. What was kept is lost.

REVOKE UPDATE (payee_name) ON finance.payment_run_item FROM app_worker;
DROP TRIGGER keep_run_item ON finance.payment_run_item;
SELECT app.deny_command('finance.payment_run_item', 'UPDATE');

CREATE OR REPLACE FUNCTION finance.check_payment_run_item_delete()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NOT EXISTS (SELECT FROM finance.payment_run r
                  WHERE r.tenant_id = OLD.tenant_id AND r.id = OLD.run_id
                    AND r.status IN ('draft', 'cancelled')) THEN
    RAISE EXCEPTION 'Payments leave a run only while it is a draft, or once it is cancelled.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_item_draft';
  END IF;
  RETURN OLD;
END
$function$;

DROP TABLE finance.payment_run_cancelled_item;
DROP FUNCTION finance.check_payment_run_cancelled_item();
DROP FUNCTION finance.keep_run_item();
ALTER TABLE finance.payment_run_item DROP COLUMN payee_name;
