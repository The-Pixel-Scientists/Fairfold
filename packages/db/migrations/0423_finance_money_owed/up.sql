-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0423, up: money owed to the organisation (ADR 0041, ADR 0073,
-- issue 390): unspent grant to come back, an overpayment, a recoverable
-- grant. A receivable is tracked and chased and never lent: no table here
-- holds an interest rate, a fee or a balance.
--
-- - finance.owed_settings: the organisation's own kinds of money owed and
--   the wording of its reminders. One row for each tenant that has changed
--   what ships.
-- - finance.owed: what is owed, by whom and why, and the record it came
--   from if any, named by module, kind and id as a payment request is.
-- - finance.owed_plan and finance.owed_due: the dates agreed. New dates are
--   a new plan with a reason, and the old one stays.
-- - finance.owed_receipt: money that came in. One recorded in error is
--   voided, never deleted. linked_id is the repayment the receipt made on
--   the grant it came from.
-- - finance.owed_write_off: what will not come back, asked for by one
--   member and approved by another (ADR 0038).
-- - finance.owed_chase: a reminder emailed, or a call or letter noted.
--
-- What is still owed is always worked out: the amount less the receipts
-- that stand. The database refuses a receipt past what is owed, a plan that
-- does not add up to it, and a write-off no approval agreed.

CREATE TABLE finance.owed_settings (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kinds jsonb NOT NULL
    CONSTRAINT owed_settings_kinds CHECK (
      jsonb_typeof(kinds) = 'array' AND jsonb_array_length(kinds) BETWEEN 1 AND 30
      AND octet_length(kinds::text) <= 32768),
  templates jsonb NOT NULL
    CONSTRAINT owed_settings_templates CHECK (
      jsonb_typeof(templates) = 'array' AND jsonb_array_length(templates) BETWEEN 1 AND 20
      AND octet_length(templates::text) <= 131072),
  chase_days integer NOT NULL
    CONSTRAINT owed_settings_chase_days CHECK (chase_days BETWEEN 1 AND 365),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT owed_settings_once UNIQUE (tenant_id),
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('finance.owed_settings');
SELECT app.deny_command('finance.owed_settings', 'DELETE');
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON finance.owed_settings
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      INSERT (tenant_id, kinds, templates, chase_days, updated_by),
      UPDATE (kinds, templates, chase_days, updated_by)
   ON finance.owed_settings TO app_api;

CREATE TABLE finance.owed (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- What the payer quotes, unique in the organisation.
  reference text NOT NULL
    CONSTRAINT owed_reference CHECK (reference ~ '^[A-Za-z0-9][A-Za-z0-9 ./_:#-]{0,59}$'),
  payer_party_id uuid NOT NULL,
  kind_key text NOT NULL CONSTRAINT owed_kind_key CHECK (kind_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  amount_minor bigint NOT NULL
    CONSTRAINT owed_amount CHECK (amount_minor BETWEEN 1 AND 100000000000),
  currency text NOT NULL CONSTRAINT owed_currency CHECK (currency ~ '^[A-Z]{3}$'),
  agreed_on date NOT NULL CONSTRAINT owed_agreed_on CHECK (agreed_on >= DATE '2000-01-01'),
  reason text NOT NULL
    CONSTRAINT owed_reason_length CHECK (char_length(reason) BETWEEN 1 AND 2000)
    CONSTRAINT owed_reason_text CHECK (reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  source_module text CONSTRAINT owed_source_module CHECK (source_module ~ '^[a-z]{1,30}$'),
  source_kind text CONSTRAINT owed_source_kind CHECK (source_kind ~ '^[a-z][a-z_]{0,62}$'),
  source_id uuid,
  status text NOT NULL DEFAULT 'open'
    CONSTRAINT owed_status CHECK (status IN ('open', 'cancelled', 'written_off')),
  close_reason text NOT NULL DEFAULT ''
    CONSTRAINT owed_close_reason_length CHECK (char_length(close_reason) BETWEEN 0 AND 2000)
    CONSTRAINT owed_close_reason_text CHECK (close_reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  closed_at timestamptz,
  closed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT owed_reference_once UNIQUE (tenant_id, reference),
  CONSTRAINT owed_source CHECK (num_nonnulls(source_module, source_kind, source_id) IN (0, 3)),
  CONSTRAINT owed_closed CHECK (
    (status = 'open') = (closed_at IS NULL) AND (closed_at IS NULL) = (closed_by IS NULL)
    AND (status <> 'open' OR close_reason = '')),
  FOREIGN KEY (tenant_id, payer_party_id) REFERENCES party.party (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, closed_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX owed_payer ON finance.owed (tenant_id, payer_party_id);
CREATE INDEX owed_source_record ON finance.owed (tenant_id, source_module, source_kind, source_id)
  WHERE source_id IS NOT NULL;
CREATE INDEX owed_open ON finance.owed (tenant_id, agreed_on) WHERE status = 'open';
CREATE INDEX owed_closed_by ON finance.owed (tenant_id, closed_by) WHERE closed_by IS NOT NULL;
CREATE INDEX owed_created_by ON finance.owed (tenant_id, created_by);
CREATE INDEX owed_updated_by ON finance.owed (tenant_id, updated_by);
SELECT app.enable_tenant_rls('finance.owed');
SELECT app.deny_command('finance.owed', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON finance.owed
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON finance.owed
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
-- Erased is final (ADR 0027): no new debt is recorded for an erased party.
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF payer_party_id ON finance.owed
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('payer_party_id');

CREATE TABLE finance.owed_plan (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owed_id uuid NOT NULL,
  version integer NOT NULL CONSTRAINT owed_plan_version CHECK (version BETWEEN 1 AND 1000),
  -- Why the dates changed. The first plan needs none.
  reason text NOT NULL DEFAULT ''
    CONSTRAINT owed_plan_reason_length CHECK (char_length(reason) BETWEEN 0 AND 1000)
    CONSTRAINT owed_plan_reason_text CHECK (reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT owed_plan_once UNIQUE (tenant_id, owed_id, version),
  CONSTRAINT owed_plan_reasoned CHECK (version = 1 OR reason <> ''),
  FOREIGN KEY (tenant_id, owed_id) REFERENCES finance.owed (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX owed_plan_created_by ON finance.owed_plan (tenant_id, created_by);
SELECT app.enable_tenant_rls('finance.owed_plan');
SELECT app.deny_command('finance.owed_plan', 'UPDATE');
SELECT app.deny_command('finance.owed_plan', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON finance.owed_plan
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();

CREATE TABLE finance.owed_due (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL,
  due_on date NOT NULL
    CONSTRAINT owed_due_on CHECK (due_on >= DATE '2000-01-01' AND due_on < DATE '2101-01-01'),
  amount_minor bigint NOT NULL
    CONSTRAINT owed_due_amount CHECK (amount_minor BETWEEN 1 AND 100000000000),
  UNIQUE (tenant_id, id),
  CONSTRAINT owed_due_once UNIQUE (tenant_id, plan_id, due_on),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES finance.owed_plan (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('finance.owed_due');
SELECT app.deny_command('finance.owed_due', 'UPDATE');
SELECT app.deny_command('finance.owed_due', 'DELETE');

-- A plan's dates add up to what is owed, checked when the transaction
-- commits, so a date can't be added to a plan already kept.
CREATE FUNCTION finance.check_owed_plan()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  plan uuid := CASE WHEN TG_TABLE_NAME = 'owed_plan' THEN NEW.id
                    ELSE (pg_catalog.to_jsonb(NEW) ->> 'plan_id')::uuid END;
  owed_minor bigint;
  planned numeric;
BEGIN
  SELECT o.amount_minor INTO owed_minor
    FROM finance.owed_plan p
    JOIN finance.owed o ON o.tenant_id = p.tenant_id AND o.id = p.owed_id
   WHERE p.tenant_id = NEW.tenant_id AND p.id = plan;
  SELECT sum(d.amount_minor) INTO planned FROM finance.owed_due d
   WHERE d.tenant_id = NEW.tenant_id AND d.plan_id = plan;
  IF planned IS DISTINCT FROM owed_minor THEN
    RAISE EXCEPTION 'The dates agreed add up to what is owed.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'owed_plan_total';
  END IF;
  RETURN NULL;
END
$function$;
CREATE CONSTRAINT TRIGGER check_owed_plan AFTER INSERT ON finance.owed_plan
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION finance.check_owed_plan();
CREATE CONSTRAINT TRIGGER check_owed_plan AFTER INSERT ON finance.owed_due
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION finance.check_owed_plan();

CREATE TABLE finance.owed_receipt (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owed_id uuid NOT NULL,
  received_on date NOT NULL
    CONSTRAINT owed_receipt_on CHECK (received_on >= DATE '2000-01-01'),
  amount_minor bigint NOT NULL
    CONSTRAINT owed_receipt_amount CHECK (amount_minor BETWEEN 1 AND 100000000000),
  reference text
    CONSTRAINT owed_receipt_reference CHECK (reference ~ '^[A-Za-z0-9][A-Za-z0-9 ./_:#-]{0,59}$'),
  note text NOT NULL DEFAULT ''
    CONSTRAINT owed_receipt_note_length CHECK (char_length(note) BETWEEN 0 AND 1000)
    CONSTRAINT owed_receipt_note_text CHECK (note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  linked_id uuid,
  status text NOT NULL DEFAULT 'recorded'
    CONSTRAINT owed_receipt_status CHECK (status IN ('recorded', 'voided')),
  voided_at timestamptz,
  voided_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT owed_receipt_voided CHECK (
    (status = 'voided') = (voided_at IS NOT NULL) AND (voided_at IS NULL) = (voided_by IS NULL)),
  FOREIGN KEY (tenant_id, owed_id) REFERENCES finance.owed (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, voided_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX owed_receipt_owed ON finance.owed_receipt (tenant_id, owed_id, received_on);
CREATE INDEX owed_receipt_day ON finance.owed_receipt (tenant_id, received_on)
  WHERE status = 'recorded';
CREATE UNIQUE INDEX owed_receipt_linked ON finance.owed_receipt (tenant_id, linked_id)
  WHERE linked_id IS NOT NULL;
CREATE INDEX owed_receipt_voided_by ON finance.owed_receipt (tenant_id, voided_by)
  WHERE voided_by IS NOT NULL;
CREATE INDEX owed_receipt_created_by ON finance.owed_receipt (tenant_id, created_by);
SELECT app.enable_tenant_rls('finance.owed_receipt');
SELECT app.deny_command('finance.owed_receipt', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON finance.owed_receipt
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();

-- A receipt is recorded against open money owed, never past what is owed,
-- and changes once at most: it is voided.
CREATE FUNCTION finance.check_owed_receipt()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  parent record;
  received numeric;
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() THEN
    RAISE EXCEPTION 'A receipt belongs to the tenant of this session.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF OLD.status = 'voided' OR NEW.status <> 'voided'
       OR (NEW.id, NEW.owed_id, NEW.received_on, NEW.amount_minor, NEW.reference, NEW.note,
           NEW.linked_id, NEW.created_at, NEW.created_by)
          IS DISTINCT FROM
          (OLD.id, OLD.owed_id, OLD.received_on, OLD.amount_minor, OLD.reference, OLD.note,
           OLD.linked_id, OLD.created_at, OLD.created_by) THEN
      RAISE EXCEPTION 'A receipt only changes by being voided, once.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'owed_receipt_fixed';
    END IF;
    NEW.voided_at := pg_catalog.now();
    RETURN NEW;
  END IF;
  SELECT o.status, o.amount_minor INTO parent FROM finance.owed o
   WHERE o.tenant_id = NEW.tenant_id AND o.id = NEW.owed_id FOR UPDATE;
  IF NOT FOUND THEN
    -- The foreign key refuses it.
    RETURN NEW;
  END IF;
  IF parent.status <> 'open' THEN
    RAISE EXCEPTION 'Money is received against what is still open.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'owed_receipt_open';
  END IF;
  SELECT coalesce(sum(r.amount_minor), 0) INTO received FROM finance.owed_receipt r
   WHERE r.tenant_id = NEW.tenant_id AND r.owed_id = NEW.owed_id AND r.status = 'recorded';
  IF received + NEW.amount_minor > parent.amount_minor THEN
    RAISE EXCEPTION 'No more is received than is owed.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'owed_receipt_over';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_owed_receipt BEFORE INSERT OR UPDATE ON finance.owed_receipt
  FOR EACH ROW EXECUTE FUNCTION finance.check_owed_receipt();
GRANT SELECT,
      INSERT (tenant_id, owed_id, received_on, amount_minor, reference, note, linked_id, created_by),
      UPDATE (status, voided_at, voided_by)
   ON finance.owed_receipt TO app_api;

-- One member asks to write off what is left, and others approve it. The
-- amount is what was left when it was asked, and cannot change after.
CREATE TABLE finance.owed_write_off (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owed_id uuid NOT NULL,
  amount_minor bigint NOT NULL
    CONSTRAINT owed_write_off_amount CHECK (amount_minor BETWEEN 1 AND 100000000000),
  reason text NOT NULL
    CONSTRAINT owed_write_off_reason_length CHECK (char_length(reason) BETWEEN 1 AND 2000)
    CONSTRAINT owed_write_off_reason_text CHECK (reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  status text NOT NULL DEFAULT 'requested'
    CONSTRAINT owed_write_off_status
      CHECK (status IN ('requested', 'applied', 'rejected', 'withdrawn')),
  approval_request_id uuid NOT NULL,
  definition_key text NOT NULL DEFAULT 'finance.owed_write_off'
    CONSTRAINT owed_write_off_approval_key CHECK (definition_key = 'finance.owed_write_off'),
  step_id text NOT NULL DEFAULT 'approve_write_off'
    CONSTRAINT owed_write_off_approval_step CHECK (step_id = 'approve_write_off'),
  settled_at timestamptz,
  settled_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, approval_request_id),
  CONSTRAINT owed_write_off_settled CHECK (
    (status = 'requested') = (settled_at IS NULL) AND (settled_at IS NULL) = (settled_by IS NULL)),
  FOREIGN KEY (tenant_id, owed_id) REFERENCES finance.owed (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, approval_request_id, definition_key, step_id)
    REFERENCES app.approval_request (tenant_id, id, definition_key, step_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, settled_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX owed_write_off_waiting ON finance.owed_write_off (tenant_id, owed_id)
  WHERE status = 'requested';
CREATE INDEX owed_write_off_owed ON finance.owed_write_off (tenant_id, owed_id);
CREATE INDEX owed_write_off_created_by ON finance.owed_write_off (tenant_id, created_by);
CREATE INDEX owed_write_off_settled_by ON finance.owed_write_off (tenant_id, settled_by)
  WHERE settled_by IS NOT NULL;
SELECT app.enable_tenant_rls('finance.owed_write_off');
SELECT app.deny_command('finance.owed_write_off', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON finance.owed_write_off
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER check_approval_link BEFORE INSERT ON finance.owed_write_off
  FOR EACH ROW EXECUTE FUNCTION app.check_approval_link();

CREATE FUNCTION finance.check_owed_write_off_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  approval text;
BEGIN
  IF OLD.status <> 'requested' THEN
    RAISE EXCEPTION 'A settled write-off does not change.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'owed_write_off_settled_fixed';
  END IF;
  IF (NEW.tenant_id, NEW.id, NEW.owed_id, NEW.amount_minor, NEW.reason, NEW.approval_request_id,
      NEW.definition_key, NEW.step_id, NEW.created_at, NEW.created_by)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.owed_id, OLD.amount_minor, OLD.reason, OLD.approval_request_id,
      OLD.definition_key, OLD.step_id, OLD.created_at, OLD.created_by) THEN
    RAISE EXCEPTION 'A write-off keeps what it asked for.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'owed_write_off_fixed';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    SELECT r.status INTO approval FROM app.approval_request r
     WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.approval_request_id;
    IF approval IS DISTINCT FROM
       (CASE NEW.status WHEN 'applied' THEN 'approved' ELSE NEW.status END) THEN
      RAISE EXCEPTION 'A write-off settles as its approval request did.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'owed_write_off_approval_needed';
    END IF;
    NEW.settled_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_owed_write_off_change BEFORE UPDATE ON finance.owed_write_off
  FOR EACH ROW EXECUTE FUNCTION finance.check_owed_write_off_change();
GRANT SELECT,
      INSERT (tenant_id, owed_id, amount_minor, reason, approval_request_id, created_by),
      UPDATE (status, settled_at, settled_by)
   ON finance.owed_write_off TO app_api;

-- What is owed keeps who owes it, how much and where it came from. It is
-- written off only when a write-off of it was approved, cancelled only
-- while nothing has come in, and either can be opened again.
CREATE FUNCTION finance.check_owed_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF (NEW.tenant_id, NEW.id, NEW.amount_minor, NEW.currency, NEW.source_module, NEW.source_kind,
      NEW.source_id, NEW.created_at, NEW.created_by)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.amount_minor, OLD.currency, OLD.source_module, OLD.source_kind,
      OLD.source_id, OLD.created_at, OLD.created_by) THEN
    RAISE EXCEPTION 'Money owed keeps its amount and where it came from.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'owed_fixed';
  END IF;
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    NEW.closed_at := OLD.closed_at;
    RETURN NEW;
  END IF;
  IF NEW.status <> 'open' AND OLD.status <> 'open' THEN
    RAISE EXCEPTION 'Open it again before closing it another way.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'owed_closed_already';
  END IF;
  IF NEW.status = 'cancelled' AND EXISTS (
       SELECT FROM finance.owed_receipt r
        WHERE r.tenant_id = NEW.tenant_id AND r.owed_id = NEW.id AND r.status = 'recorded') THEN
    RAISE EXCEPTION 'Money has come in, so this cannot be cancelled.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'owed_cancel_received';
  END IF;
  IF NEW.status = 'written_off' AND NOT EXISTS (
       SELECT FROM finance.owed_write_off w
        WHERE w.tenant_id = NEW.tenant_id AND w.owed_id = NEW.id AND w.status = 'applied'
          AND w.settled_at = pg_catalog.now()) THEN
    RAISE EXCEPTION 'Money is written off only when that has been approved.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'owed_write_off_needed';
  END IF;
  NEW.closed_at := CASE WHEN NEW.status = 'open' THEN NULL ELSE pg_catalog.now() END;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_owed_change BEFORE UPDATE ON finance.owed
  FOR EACH ROW EXECUTE FUNCTION finance.check_owed_change();
GRANT SELECT,
      INSERT (tenant_id, reference, payer_party_id, kind_key, amount_minor, currency, agreed_on,
              reason, source_module, source_kind, source_id, created_by, updated_by),
      UPDATE (reference, payer_party_id, kind_key, agreed_on, reason, status, close_reason,
              closed_at, closed_by, updated_by)
   ON finance.owed TO app_api;
GRANT SELECT, INSERT (tenant_id, owed_id, version, reason, created_by)
   ON finance.owed_plan TO app_api;
GRANT SELECT, INSERT (tenant_id, plan_id, due_on, amount_minor) ON finance.owed_due TO app_api;

-- Each time the payer was chased. An email is written here first and sent
-- by the worker, which records what happened; anything else is a note of
-- what a member did. The address is never kept: the worker reads the
-- person's own when it sends. Erasing the person clears the words.
CREATE TABLE finance.owed_chase (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owed_id uuid NOT NULL,
  -- Who owed it, so what was written about them is found with the rest of theirs.
  payer_party_id uuid NOT NULL,
  way text NOT NULL
    CONSTRAINT owed_chase_way CHECK (way IN ('email', 'letter', 'call', 'meeting', 'other')),
  chased_on date NOT NULL CONSTRAINT owed_chase_on CHECK (chased_on >= DATE '2000-01-01'),
  person_id uuid,
  template_key text
    CONSTRAINT owed_chase_template CHECK (template_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  subject text
    CONSTRAINT owed_chase_subject_length CHECK (char_length(subject) BETWEEN 1 AND 200)
    CONSTRAINT owed_chase_subject_text CHECK (subject !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  body text
    CONSTRAINT owed_chase_body_length CHECK (char_length(body) BETWEEN 1 AND 5000)
    CONSTRAINT owed_chase_body_text CHECK (body !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  status text NOT NULL
    CONSTRAINT owed_chase_status CHECK (status IN ('noted', 'waiting', 'sent', 'skipped', 'failed')),
  outcome_code text CONSTRAINT owed_chase_outcome CHECK (outcome_code ~ '^[a-z][a-z_]{0,39}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT owed_chase_shape CHECK (
    (way = 'email') = (status <> 'noted')
    AND (way <> 'email' OR person_id IS NOT NULL)
    AND (status IN ('skipped', 'failed')) = (outcome_code IS NOT NULL)
    AND (status <> 'waiting' OR (subject IS NOT NULL AND body IS NOT NULL))),
  FOREIGN KEY (tenant_id, owed_id) REFERENCES finance.owed (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, payer_party_id) REFERENCES party.party (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX owed_chase_owed ON finance.owed_chase (tenant_id, owed_id, chased_on);
CREATE INDEX owed_chase_payer ON finance.owed_chase (tenant_id, payer_party_id);
CREATE INDEX owed_chase_person ON finance.owed_chase (tenant_id, person_id)
  WHERE person_id IS NOT NULL;
CREATE INDEX owed_chase_created_by ON finance.owed_chase (tenant_id, created_by);
SELECT app.enable_tenant_rls('finance.owed_chase');
SELECT app.deny_command('finance.owed_chase', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON finance.owed_chase
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id ON finance.owed_chase
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
GRANT SELECT,
      INSERT (tenant_id, owed_id, payer_party_id, way, chased_on, person_id, template_key, subject,
              body, status, created_by),
      UPDATE (payer_party_id, person_id)
   ON finance.owed_chase TO app_api;

-- A task on money owed (migration 0305).
CREATE TABLE finance.owed_task (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL,
  owed_id uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT owed_task_once UNIQUE (tenant_id, task_id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES app.task (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, owed_id) REFERENCES finance.owed (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX owed_task_owed ON finance.owed_task (tenant_id, owed_id);
SELECT app.enable_tenant_rls('finance.owed_task');
SELECT app.deny_command('finance.owed_task', 'UPDATE');
SELECT app.deny_command('finance.owed_task', 'DELETE');
GRANT SELECT, INSERT (tenant_id, task_id, owed_id) ON finance.owed_task TO app_api;

-- Subject access reads every table that leads to a payer. The worker sends
-- a chase and records the outcome, and erasure clears an erased person's words.
GRANT SELECT ON finance.owed, finance.owed_plan, finance.owed_due, finance.owed_receipt,
  finance.owed_write_off, finance.owed_chase, finance.owed_task
  TO app_worker;
GRANT UPDATE (status, outcome_code, subject, body) ON finance.owed_chase TO app_worker;
-- The warehouse reads amounts, dates and codes: never a reason, a note or a reminder.
GRANT SELECT (tenant_id, id, payer_party_id, kind_key, amount_minor, currency, agreed_on,
              source_module, source_kind, source_id, status, closed_at, created_at)
   ON finance.owed TO app_warehouse;
GRANT SELECT (tenant_id, kinds) ON finance.owed_settings TO app_warehouse;
GRANT SELECT (tenant_id, id, owed_id, version) ON finance.owed_plan TO app_warehouse;
GRANT SELECT (tenant_id, id, plan_id, due_on, amount_minor) ON finance.owed_due TO app_warehouse;
GRANT SELECT (tenant_id, id, owed_id, received_on, amount_minor, status, created_at)
   ON finance.owed_receipt TO app_warehouse;

SELECT pgboss.create_queue('finance.owed_email.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('finance.owed_email',
  '{"policy": "exclusive", "deadLetter": "finance.owed_email.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('finance.owed_email.dead', 'tenant'), ('finance.owed_email', 'tenant');
