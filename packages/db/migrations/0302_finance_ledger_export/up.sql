-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0302, up: finance system references and the layout of the
-- ledger export (issue 206).
--
-- - finance.reference: the code a funder's own finance system knows a payee
--   or a payment by, such as a supplier number or a ledger transaction id.
--   One for each payee and each payment request. A reference is a short
--   code that starts with a letter or digit, so no spreadsheet reads it as a
--   formula when it is exported. A payee or payment with none has no row.
-- - finance.ledger_layout: which columns the export of payments and
--   commitments has, in what order, and how it writes dates and amounts.
--   One row for each tenant that has changed the shipped layout.
--
-- Each row is the tenant's own under row-level security. Whoever changes a
-- row is the session's own member, as in migration 0144. The grant's own
-- reference is the grant tool's (migration 0303), as a payment request's
-- source is (ADR 0016).

CREATE TABLE finance.reference (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payee_party_id uuid,
  payment_request_id uuid,
  reference text NOT NULL
    CONSTRAINT reference_code CHECK (reference ~ '^[A-Za-z0-9][A-Za-z0-9 ./_:#-]{0,59}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT reference_one_subject CHECK (num_nonnulls(payee_party_id, payment_request_id) = 1),
  FOREIGN KEY (tenant_id, payee_party_id) REFERENCES party.party (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, payment_request_id)
    REFERENCES finance.payment_request (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX reference_payee_once ON finance.reference (tenant_id, payee_party_id)
  WHERE payee_party_id IS NOT NULL;
CREATE UNIQUE INDEX reference_payment_once ON finance.reference (tenant_id, payment_request_id)
  WHERE payment_request_id IS NOT NULL;
CREATE INDEX reference_updated_by ON finance.reference (tenant_id, updated_by);
SELECT app.enable_tenant_rls('finance.reference');
CREATE TRIGGER set_updated_at BEFORE UPDATE ON finance.reference
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
-- Erased is final (ADR 0027): nothing is entered for an erased payee.
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF payee_party_id ON finance.reference
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('payee_party_id');

CREATE TABLE finance.ledger_layout (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  columns text[] NOT NULL
    CONSTRAINT ledger_layout_columns CHECK (
      cardinality(columns) BETWEEN 1 AND 16
      AND array_position(columns, NULL) IS NULL
      AND columns <@ ARRAY['date', 'kind', 'due_on', 'paid_on', 'amount', 'currency',
                           'payee_name', 'payee_id', 'payee_reference', 'grant_id',
                           'grant_reference', 'instalment_id', 'payment_id',
                           'payment_reference', 'basis', 'status']::text[]),
  date_format text NOT NULL CHECK (date_format IN ('iso', 'uk')),
  amount_format text NOT NULL CHECK (amount_format IN ('pounds', 'pence')),
  header boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT ledger_layout_once UNIQUE (tenant_id),
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('finance.ledger_layout');
SELECT app.deny_command('finance.ledger_layout', 'DELETE');
CREATE TRIGGER set_updated_at BEFORE UPDATE ON finance.ledger_layout
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- The session's own member changes a reference or the layout, and a
-- layout names each column once. An update that changes nothing is let be.
CREATE FUNCTION finance.check_ledger_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF NEW.updated_by IS DISTINCT FROM finance.acting_member(false) THEN
    RAISE EXCEPTION 'Only the member of this session can change this.'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'finance_actor';
  END IF;
  IF TG_TABLE_NAME = 'ledger_layout' THEN
    IF (SELECT count(DISTINCT c) FROM unnest(NEW.columns) AS c) <> cardinality(NEW.columns) THEN
      RAISE EXCEPTION 'A layout names each column once.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_layout_columns_once';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_reference_change BEFORE INSERT OR UPDATE ON finance.reference
  FOR EACH ROW EXECUTE FUNCTION finance.check_ledger_change();
CREATE TRIGGER check_layout_change BEFORE INSERT OR UPDATE ON finance.ledger_layout
  FOR EACH ROW EXECUTE FUNCTION finance.check_ledger_change();

GRANT SELECT, DELETE,
      INSERT (tenant_id, payee_party_id, payment_request_id, reference, updated_by),
      UPDATE (reference, updated_by)
   ON finance.reference TO app_api;
GRANT SELECT,
      INSERT (tenant_id, columns, date_format, amount_format, header, updated_by),
      UPDATE (columns, date_format, amount_format, header, updated_by)
   ON finance.ledger_layout TO app_api;
