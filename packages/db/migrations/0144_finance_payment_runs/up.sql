-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0144, up: payment requests and payment runs (ADR 0041, ADR 0043,
-- ADR 0052).
--
-- A payment request is another module's ask to pay a payee an amount due on
-- a date. It names its source by module, kind and id, with no foreign key
-- across modules (ADR 0016), and one live request exists for each source. A
-- payment run gathers requests into items. Each item pins the bank account
-- version it pays by a real foreign key and copies the payee and the amount,
-- so the record of what was approved and paid never changes. No column holds
-- free text.
--
-- A run is a draft, then submitted for approval, then released, when its
-- payment file is made, then paid; or it is cancelled before it is paid. The
-- database checks again what the server checks (rule 6, rule 9): the member
-- is the one the session proves, the approval request was made by whoever
-- made the run and is approved before release, releasing needs a step-up,
-- every item still pays the payee's active bank details, and ADR 0043's
-- separation of duties holds: nobody who entered a version approves a run
-- that pays it, and for each version at least one approver of the run did
-- not approve that version. Amounts are positive whole pence up to the
-- platform cap, in pounds (ADR 0041). The migration writes no audit event.

CREATE TABLE finance.payment_request (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payee_party_id uuid NOT NULL,
  amount_minor bigint NOT NULL
    CONSTRAINT payment_request_amount CHECK (amount_minor BETWEEN 1 AND 100000000000),
  currency text NOT NULL DEFAULT 'GBP'
    CONSTRAINT payment_request_currency_check CHECK (currency IN ('GBP')),
  due_on date NOT NULL,
  source_module text NOT NULL
    CONSTRAINT payment_request_source_module_format CHECK (source_module ~ '^[a-z]{1,30}$'),
  source_kind text NOT NULL
    CONSTRAINT payment_request_source_kind_format CHECK (source_kind ~ '^[a-z][a-z_]{0,62}$'),
  source_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'requested' CONSTRAINT payment_request_status_check
    CHECK (status IN ('requested', 'paid', 'cancelled')),
  requested_by uuid NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  paid_on date,
  cancelled_by uuid,
  cancelled_at timestamptz,
  UNIQUE (tenant_id, id),
  CONSTRAINT payment_request_closed CHECK (
    (status = 'paid') = (paid_on IS NOT NULL)
    AND (status = 'cancelled') = (cancelled_at IS NOT NULL)
    AND (cancelled_at IS NULL) = (cancelled_by IS NULL)),
  FOREIGN KEY (tenant_id, payee_party_id) REFERENCES party.party (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, requested_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, cancelled_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
-- One live request for each source; a cancelled one may be asked for again.
CREATE UNIQUE INDEX payment_request_source_once
  ON finance.payment_request (tenant_id, source_module, source_kind, source_id)
  WHERE status <> 'cancelled';
CREATE INDEX payment_request_waiting
  ON finance.payment_request (tenant_id, due_on, id) WHERE status = 'requested';
CREATE INDEX payment_request_payee ON finance.payment_request (tenant_id, payee_party_id);
SELECT app.enable_tenant_rls('finance.payment_request');
SELECT app.deny_command('finance.payment_request', 'DELETE');
-- Erased is final (ADR 0027): no payment is asked for an erased payee.
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF payee_party_id
  ON finance.payment_request
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('payee_party_id');

CREATE TABLE finance.payment_run (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'draft' CONSTRAINT payment_run_status_check
    CHECK (status IN ('draft', 'submitted', 'released', 'paid', 'cancelled')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  released_by uuid,
  released_at timestamptz,
  release_count integer NOT NULL DEFAULT 0
    CONSTRAINT payment_run_release_count CHECK (release_count >= 0),
  file_sha256 bytea CONSTRAINT payment_run_file_sha256_size CHECK (octet_length(file_sha256) = 32),
  paid_on date,
  paid_by uuid,
  paid_at timestamptz,
  cancelled_by uuid,
  cancelled_at timestamptz,
  UNIQUE (tenant_id, id),
  CONSTRAINT payment_run_released CHECK (
    (released_at IS NULL) = (released_by IS NULL)
    AND (released_at IS NULL) = (file_sha256 IS NULL)
    AND (released_at IS NULL) = (release_count = 0)
    AND (status NOT IN ('released', 'paid') OR released_at IS NOT NULL)
    AND (released_at IS NULL OR submitted_at IS NOT NULL)),
  CONSTRAINT payment_run_paid CHECK (
    (status = 'paid') = (paid_on IS NOT NULL)
    AND (paid_on IS NULL) = (paid_by IS NULL)
    AND (paid_on IS NULL) = (paid_at IS NULL)),
  CONSTRAINT payment_run_cancelled CHECK (
    (status = 'cancelled') = (cancelled_at IS NOT NULL)
    AND (cancelled_at IS NULL) = (cancelled_by IS NULL)),
  CONSTRAINT payment_run_submitted CHECK (status = 'draft' OR status = 'cancelled'
    OR submitted_at IS NOT NULL),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, released_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, paid_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, cancelled_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX payment_run_recent ON finance.payment_run (tenant_id, created_at DESC, id);
SELECT app.enable_tenant_rls('finance.payment_run');
SELECT app.deny_command('finance.payment_run', 'DELETE');

CREATE TABLE finance.payment_run_item (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL,
  request_id uuid NOT NULL,
  bank_account_version_id uuid NOT NULL,
  payee_party_id uuid NOT NULL,
  amount_minor bigint NOT NULL
    CONSTRAINT payment_run_item_amount CHECK (amount_minor BETWEEN 1 AND 100000000000),
  currency text NOT NULL CONSTRAINT payment_run_item_currency_check CHECK (currency IN ('GBP')),
  -- No earlier paid run paid this version, so the run's approvers see it marked (ADR 0043).
  new_account boolean NOT NULL DEFAULT false,
  UNIQUE (tenant_id, id),
  -- A request is in one run at a time; a cancelled run gives its requests back.
  CONSTRAINT payment_run_item_request_once UNIQUE (tenant_id, request_id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES finance.payment_run (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, request_id)
    REFERENCES finance.payment_request (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, bank_account_version_id)
    REFERENCES finance.bank_account_version (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, payee_party_id) REFERENCES party.party (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX payment_run_item_run ON finance.payment_run_item (tenant_id, run_id);
CREATE INDEX payment_run_item_version
  ON finance.payment_run_item (tenant_id, bank_account_version_id);
SELECT app.enable_tenant_rls('finance.payment_run_item');
SELECT app.deny_command('finance.payment_run_item', 'UPDATE');
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF payee_party_id
  ON finance.payment_run_item
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('payee_party_id');

-- The engine's link from an approval request to the run it is about.
CREATE TABLE finance.payment_run_approval (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_run_id uuid NOT NULL,
  approval_request_id uuid NOT NULL,
  definition_key text NOT NULL DEFAULT 'finance.payment_run'
    CONSTRAINT payment_run_approval_key CHECK (definition_key = 'finance.payment_run'),
  step_id text NOT NULL DEFAULT 'approve_run'
    CONSTRAINT payment_run_approval_step CHECK (step_id = 'approve_run'),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, payment_run_id),
  UNIQUE (tenant_id, approval_request_id),
  FOREIGN KEY (tenant_id, payment_run_id)
    REFERENCES finance.payment_run (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, approval_request_id, definition_key, step_id)
    REFERENCES app.approval_request (tenant_id, id, definition_key, step_id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('finance.payment_run_approval');
SELECT app.deny_command('finance.payment_run_approval', 'UPDATE');
SELECT app.deny_command('finance.payment_run_approval', 'DELETE');

-- Whether a payee can be paid now: it has active bank details and no newer
-- version waiting in its cooling-off period (ADR 0043). Reads as the caller.
CREATE FUNCTION finance.payee_payable(payee uuid)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT finance.active_bank_account_version(payee) IS NOT NULL
     AND NOT EXISTS (SELECT FROM finance.bank_account_version v
                      WHERE v.tenant_id = app.current_tenant_id() AND v.payee_party_id = payee
                        AND v.status = 'approved' AND v.active_from > pg_catalog.now());
END;
REVOKE ALL ON FUNCTION finance.payee_payable(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.payee_payable(uuid) TO app_api;

-- A request is made by the member of this session; the database sets the rest.
CREATE FUNCTION finance.check_payment_request_insert()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.requested_by IS DISTINCT FROM finance.acting_member(false) THEN
    RAISE EXCEPTION 'Only the member of this session can ask for a payment.'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'finance_actor';
  END IF;
  NEW.status := 'requested';
  NEW.requested_at := pg_catalog.now();
  NEW.paid_on := NULL;
  NEW.cancelled_by := NULL;
  NEW.cancelled_at := NULL;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_payment_request_insert BEFORE INSERT ON finance.payment_request
  FOR EACH ROW EXECUTE FUNCTION finance.check_payment_request_insert();

-- A request only closes: paid with the run that holds it, on that run's
-- date, or cancelled while no run holds it.
CREATE FUNCTION finance.check_payment_request_update()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  run_paid_on date;
BEGIN
  IF (NEW.tenant_id, NEW.id, NEW.payee_party_id, NEW.amount_minor, NEW.currency, NEW.due_on,
      NEW.source_module, NEW.source_kind, NEW.source_id, NEW.requested_by, NEW.requested_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.payee_party_id, OLD.amount_minor, OLD.currency, OLD.due_on,
      OLD.source_module, OLD.source_kind, OLD.source_id, OLD.requested_by, OLD.requested_at) THEN
    RAISE EXCEPTION 'A payment request keeps its payee, amount, date and source.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_fixed';
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF OLD.status <> 'requested' THEN
    RAISE EXCEPTION 'A paid or cancelled payment request never changes.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_final';
  END IF;
  IF NEW.status = 'paid' THEN
    SELECT r.paid_on INTO run_paid_on
      FROM finance.payment_run_item i
      JOIN finance.payment_run r ON r.tenant_id = i.tenant_id AND r.id = i.run_id
     WHERE i.tenant_id = NEW.tenant_id AND i.request_id = NEW.id AND r.status = 'paid';
    IF run_paid_on IS NULL THEN
      RAISE EXCEPTION 'A request is paid only by a paid run that holds it.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_paid_by_run';
    END IF;
    NEW.paid_on := run_paid_on;
    NEW.cancelled_by := NULL;
    NEW.cancelled_at := NULL;
  ELSIF NEW.status = 'cancelled' THEN
    IF EXISTS (SELECT FROM finance.payment_run_item i
                WHERE i.tenant_id = NEW.tenant_id AND i.request_id = NEW.id) THEN
      RAISE EXCEPTION 'A request in a payment run cannot be cancelled.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_in_run';
    END IF;
    NEW.cancelled_by := finance.acting_member(false);
    NEW.cancelled_at := pg_catalog.now();
    NEW.paid_on := NULL;
  ELSIF (NEW.paid_on, NEW.cancelled_by, NEW.cancelled_at) IS DISTINCT FROM
        (OLD.paid_on, OLD.cancelled_by, OLD.cancelled_at) THEN
    RAISE EXCEPTION 'Only a change of status closes a payment request.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_fixed';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_payment_request_update BEFORE UPDATE ON finance.payment_request
  FOR EACH ROW EXECUTE FUNCTION finance.check_payment_request_update();
GRANT SELECT,
      INSERT (tenant_id, payee_party_id, amount_minor, currency, due_on, source_module,
              source_kind, source_id, requested_by),
      UPDATE (status)
   ON finance.payment_request TO app_api;

-- A run is made by the member of this session, as a draft.
CREATE FUNCTION finance.check_payment_run_insert()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.created_by IS DISTINCT FROM finance.acting_member(false) THEN
    RAISE EXCEPTION 'Only the member of this session can make a payment run.'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'finance_actor';
  END IF;
  NEW.status := 'draft';
  NEW.created_at := pg_catalog.now();
  NEW.submitted_at := NULL;
  NEW.released_by := NULL;
  NEW.released_at := NULL;
  NEW.release_count := 0;
  NEW.file_sha256 := NULL;
  NEW.paid_on := NULL;
  NEW.paid_by := NULL;
  NEW.paid_at := NULL;
  NEW.cancelled_by := NULL;
  NEW.cancelled_at := NULL;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_payment_run_insert BEFORE INSERT ON finance.payment_run
  FOR EACH ROW EXECUTE FUNCTION finance.check_payment_run_insert();

-- Why a run cannot be released, or null if it can: the checks that make the
-- release the action that uses the approval (ADR 0043).
CREATE FUNCTION finance.payment_run_release_problem(run uuid)
  RETURNS text
  LANGUAGE plpgsql
  STABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  tenant uuid := app.current_tenant_id();
  request uuid;
BEGIN
  SELECT r.id INTO request
    FROM finance.payment_run_approval l
    JOIN app.approval_request r ON r.tenant_id = l.tenant_id AND r.id = l.approval_request_id
   WHERE l.tenant_id = tenant AND l.payment_run_id = run AND r.status = 'approved';
  IF request IS NULL THEN
    RETURN 'payment_run_approval_needed';
  END IF;
  IF NOT EXISTS (SELECT FROM finance.payment_run_item i
                  WHERE i.tenant_id = tenant AND i.run_id = run) THEN
    RETURN 'payment_run_empty';
  END IF;
  -- Every item still pays its payee's active details, with no change waiting.
  IF EXISTS (SELECT FROM finance.payment_run_item i
              WHERE i.tenant_id = tenant AND i.run_id = run
                AND (finance.active_bank_account_version(i.payee_party_id)
                       IS DISTINCT FROM i.bank_account_version_id
                     OR NOT finance.payee_payable(i.payee_party_id))) THEN
    RETURN 'payment_run_bank_details_changed';
  END IF;
  -- Nobody who entered a version approves a run that pays it.
  IF EXISTS (SELECT FROM finance.payment_run_item i
               JOIN finance.bank_account_version v
                 ON v.tenant_id = i.tenant_id AND v.id = i.bank_account_version_id
               JOIN app.approval_decision d
                 ON d.tenant_id = i.tenant_id AND d.request_id = request
                AND d.outcome = 'approve' AND d.decided_by = v.proposed_by
              WHERE i.tenant_id = tenant AND i.run_id = run) THEN
    RETURN 'payment_run_approver_entered_details';
  END IF;
  -- For each version, at least one approver of the run did not approve it.
  IF EXISTS (SELECT FROM finance.payment_run_item i
              WHERE i.tenant_id = tenant AND i.run_id = run
                AND NOT EXISTS (
                  SELECT FROM app.approval_decision d
                   WHERE d.tenant_id = tenant AND d.request_id = request AND d.outcome = 'approve'
                     AND NOT EXISTS (
                       SELECT FROM finance.bank_account_version_approval l
                         JOIN app.approval_decision vd
                           ON vd.tenant_id = l.tenant_id AND vd.request_id = l.approval_request_id
                          AND vd.outcome = 'approve' AND vd.decided_by = d.decided_by
                        WHERE l.tenant_id = tenant
                          AND l.version_id = i.bank_account_version_id))) THEN
    RETURN 'payment_run_approvers_not_independent';
  END IF;
  RETURN NULL;
END
$function$;
REVOKE ALL ON FUNCTION finance.payment_run_release_problem(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.payment_run_release_problem(uuid) TO app_api;

-- What may change on a run, and when.
CREATE FUNCTION finance.check_payment_run_update()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  actor uuid;
  problem text;
  releasing boolean;
BEGIN
  IF (NEW.tenant_id, NEW.id, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'A payment run keeps who made it and when.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_fixed';
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF OLD.status IN ('paid', 'cancelled') THEN
    RAISE EXCEPTION 'A paid or cancelled payment run never changes.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_final';
  END IF;
  -- A release raises the count by one; releasing again makes the file again.
  releasing := NEW.release_count = OLD.release_count + 1;
  IF NOT releasing AND NEW.release_count <> OLD.release_count THEN
    RAISE EXCEPTION 'A release raises the count of releases by one.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_fixed';
  END IF;

  NEW.submitted_at := OLD.submitted_at;
  NEW.released_by := OLD.released_by;
  NEW.released_at := OLD.released_at;
  NEW.release_count := OLD.release_count;
  NEW.paid_by := NULL;
  NEW.paid_at := NULL;
  NEW.cancelled_by := NULL;
  NEW.cancelled_at := NULL;

  IF OLD.status = 'draft' AND NEW.status = 'submitted' AND NOT releasing THEN
    actor := finance.acting_member(false);
    IF actor <> OLD.created_by
       OR NOT EXISTS (SELECT FROM finance.payment_run_item i
                       WHERE i.tenant_id = NEW.tenant_id AND i.run_id = NEW.id)
       OR NOT EXISTS (
         SELECT FROM finance.payment_run_approval l
           JOIN app.approval_request r
             ON r.tenant_id = l.tenant_id AND r.id = l.approval_request_id
          WHERE l.tenant_id = NEW.tenant_id AND l.payment_run_id = NEW.id
            AND r.status = 'pending' AND r.requested_by = OLD.created_by) THEN
      RAISE EXCEPTION 'A run is submitted by whoever made it, with payments in it and its approval asked for.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_submit';
    END IF;
    NEW.submitted_at := pg_catalog.now();
    NEW.file_sha256 := NULL;
    NEW.paid_on := NULL;
  ELSIF OLD.status IN ('submitted', 'released') AND NEW.status = 'released' AND releasing THEN
    actor := finance.acting_member(true);
    problem := finance.payment_run_release_problem(NEW.id);
    IF problem IS NOT NULL THEN
      RAISE EXCEPTION 'This payment run cannot be released yet.'
        USING ERRCODE = 'check_violation', CONSTRAINT = problem;
    END IF;
    IF NEW.file_sha256 IS NULL THEN
      RAISE EXCEPTION 'A release records the hash of its payment file.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_file_hash';
    END IF;
    NEW.released_by := actor;
    NEW.released_at := pg_catalog.now();
    NEW.release_count := OLD.release_count + 1;
    NEW.paid_on := NULL;
  ELSIF OLD.status = 'released' AND NEW.status = 'paid' AND NOT releasing THEN
    actor := finance.acting_member(true);
    IF NEW.paid_on IS NULL OR NEW.paid_on > (pg_catalog.now() AT TIME ZONE 'UTC')::date + 1
       OR NEW.paid_on < (OLD.released_at AT TIME ZONE 'UTC')::date - 1 THEN
      RAISE EXCEPTION 'The date paid is on or after the release and not in the future.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_paid_on';
    END IF;
    NEW.file_sha256 := OLD.file_sha256;
    NEW.paid_by := actor;
    NEW.paid_at := pg_catalog.now();
  ELSIF NEW.status = 'cancelled' AND NOT releasing THEN
    NEW.file_sha256 := OLD.file_sha256;
    NEW.paid_on := NULL;
    NEW.cancelled_by := finance.acting_member(false);
    NEW.cancelled_at := pg_catalog.now();
  ELSE
    RAISE EXCEPTION 'A payment run cannot go from % to %.', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_transition';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_payment_run_update BEFORE UPDATE ON finance.payment_run
  FOR EACH ROW EXECUTE FUNCTION finance.check_payment_run_update();
GRANT SELECT, INSERT (tenant_id, created_by), UPDATE (status, file_sha256, paid_on, release_count)
   ON finance.payment_run TO app_api;

-- An item joins a draft run, for a waiting request whose payee can be paid
-- now. The database copies the payee and amount from the request, pins the
-- payee's active bank details and marks an account no run has paid before.
CREATE FUNCTION finance.check_payment_run_item_insert()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  asked record;
BEGIN
  IF NOT EXISTS (SELECT FROM finance.payment_run r
                  WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.run_id AND r.status = 'draft'
                    AND r.created_by = finance.acting_member(false)
                    FOR UPDATE) THEN
    RAISE EXCEPTION 'Payments join a draft run, added by whoever made it.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_item_draft';
  END IF;
  SELECT q.payee_party_id, q.amount_minor, q.currency INTO asked
    FROM finance.payment_request q
   WHERE q.tenant_id = NEW.tenant_id AND q.id = NEW.request_id AND q.status = 'requested'
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only a waiting payment request joins a run.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_item_waiting';
  END IF;
  IF NOT finance.payee_payable(asked.payee_party_id) THEN
    RAISE EXCEPTION 'The payee has no active bank details, or a change is in its cooling-off period.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_item_payable';
  END IF;
  NEW.payee_party_id := asked.payee_party_id;
  NEW.amount_minor := asked.amount_minor;
  NEW.currency := asked.currency;
  NEW.bank_account_version_id := finance.active_bank_account_version(asked.payee_party_id);
  NEW.new_account := NOT EXISTS (
    SELECT FROM finance.payment_run_item i
      JOIN finance.payment_run r ON r.tenant_id = i.tenant_id AND r.id = i.run_id
     WHERE i.tenant_id = NEW.tenant_id AND r.status = 'paid'
       AND i.bank_account_version_id = NEW.bank_account_version_id);
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_payment_run_item_insert BEFORE INSERT ON finance.payment_run_item
  FOR EACH ROW EXECUTE FUNCTION finance.check_payment_run_item_insert();

-- An item leaves a draft run, or a cancelled one, which gives its request back.
CREATE FUNCTION finance.check_payment_run_item_delete()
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
CREATE TRIGGER check_payment_run_item_delete BEFORE DELETE ON finance.payment_run_item
  FOR EACH ROW EXECUTE FUNCTION finance.check_payment_run_item_delete();
GRANT SELECT, DELETE, INSERT (tenant_id, run_id, request_id) ON finance.payment_run_item TO app_api;

-- The approval of a run is asked for by whoever made it, while it is a draft.
CREATE FUNCTION finance.check_payment_run_approval()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  -- A run or request this session cannot see is left to row-level security
  -- and the foreign keys to refuse, as app.check_approval_link() leaves it.
  IF NOT EXISTS (SELECT FROM finance.payment_run p
                  WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.payment_run_id)
     OR NOT EXISTS (SELECT FROM app.approval_request r
                     WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.approval_request_id) THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT FROM finance.payment_run p
      JOIN app.approval_request r ON r.tenant_id = p.tenant_id AND r.id = NEW.approval_request_id
     WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.payment_run_id
       AND p.status = 'draft' AND r.requested_by = p.created_by) THEN
    RAISE EXCEPTION 'The approval of a run is asked for by whoever made it, while it is a draft.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_approval_requester';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_approval_link BEFORE INSERT ON finance.payment_run_approval
  FOR EACH ROW EXECUTE FUNCTION app.check_approval_link();
CREATE TRIGGER check_payment_run_approval BEFORE INSERT ON finance.payment_run_approval
  FOR EACH ROW EXECUTE FUNCTION finance.check_payment_run_approval();
GRANT SELECT, INSERT (tenant_id, payment_run_id, approval_request_id)
   ON finance.payment_run_approval TO app_api;

-- A version that a run pays keeps its details: the item is the record of
-- what was paid (ADR 0043). This replaces migration 0143's rule, which knew
-- of no payments.
CREATE FUNCTION finance.refuse_paid_details_deletion()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.account_number IS NOT NULL AND NEW.account_number IS NULL
     AND EXISTS (SELECT FROM finance.payment_run_item i
                  WHERE i.tenant_id = OLD.tenant_id AND i.bank_account_version_id = OLD.id) THEN
    RAISE EXCEPTION 'A version that a payment run pays keeps its details.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_details_kept';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER refuse_paid_details_deletion BEFORE UPDATE ON finance.bank_account_version
  FOR EACH ROW EXECUTE FUNCTION finance.refuse_paid_details_deletion();
