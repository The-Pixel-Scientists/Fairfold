-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0143, up: the finance schema and payee bank details (ADR 0041,
-- ADR 0043, ADR 0052).
--
-- A payee is a party. Each change to its bank details is a new row of
-- finance.bank_account_version, which never changes afterwards except to
-- close, to take a Confirmation of Payee result, or to lose its details when
-- they are deleted. The account name, sort code, account number and roll
-- number are sealed by the server (AES-256-GCM, a key that never reaches the
-- database), so the columns hold a nonce, ciphertext and tag. Beside them are
-- the last four digits, for display, and a per-tenant HMAC of the sort code
-- and account number, for the reused-details check. No column holds free
-- text.
--
-- A version is proposed, then approved, rejected or withdrawn. Whether an
-- approved version is active is read from active_from, the end of its
-- cooling-off period: three working days from the second approval, counting
-- Monday to Friday. Nothing runs on a timer (rule 9).
--
-- The database checks again what the server checks (rule 6): the member is
-- the one the session proves (app.session_actor(), migration 0093), entering
-- details needs a step-up in the last 5 minutes, the approval request was
-- made by whoever entered the details, and a version is approved only once
-- its request is, with a verification on record from each approver. The
-- migration writes no audit event: the server writes them with the actor
-- from the session (rule 4).

CREATE SCHEMA finance AUTHORIZATION migrator;
REVOKE ALL ON SCHEMA finance FROM PUBLIC;
GRANT USAGE ON SCHEMA finance TO app_api;

-- The member of this session, or an error. With step_up, the member must
-- have signed in again in the last 5 minutes (ADR 0010).
CREATE FUNCTION finance.acting_member(step_up boolean)
  RETURNS uuid
  LANGUAGE plpgsql
  STABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  actor record;
BEGIN
  SELECT a.membership_id, a.reauthenticated_at INTO actor FROM app.session_actor() a;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only the member of this session can do this.'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'finance_actor';
  END IF;
  IF step_up
     AND (actor.reauthenticated_at >= pg_catalog.now() - interval '5 minutes') IS NOT TRUE THEN
    RAISE EXCEPTION 'This needs the member to have signed in again in the last 5 minutes.'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'finance_step_up';
  END IF;
  RETURN actor.membership_id;
END
$function$;
REVOKE ALL ON FUNCTION finance.acting_member(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.acting_member(boolean) TO app_api;

-- The time a number of working days after a time, counting Monday to Friday
-- in UTC. Bank holidays are not counted, so the result is never earlier
-- than that many whole days.
CREATE FUNCTION finance.add_working_days(start timestamptz, days integer)
  RETURNS timestamptz
  LANGUAGE plpgsql
  IMMUTABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  result timestamptz := start;
  added integer := 0;
BEGIN
  IF days IS NULL OR days < 0 OR days > 366 THEN
    RAISE EXCEPTION 'The number of working days must be from 0 to 366.'
      USING ERRCODE = 'check_violation';
  END IF;
  WHILE added < days LOOP
    result := result + interval '1 day';
    IF pg_catalog.date_part('isodow', result AT TIME ZONE 'UTC') < 6 THEN
      added := added + 1;
    END IF;
  END LOOP;
  RETURN result;
END
$function$;
REVOKE ALL ON FUNCTION finance.add_working_days(timestamptz, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.add_working_days(timestamptz, integer) TO app_api;

CREATE TABLE finance.bank_account_version (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payee_party_id uuid NOT NULL,
  account_name bytea CONSTRAINT bank_account_version_account_name_size
    CHECK (octet_length(account_name) BETWEEN 29 AND 512),
  sort_code bytea CONSTRAINT bank_account_version_sort_code_size
    CHECK (octet_length(sort_code) BETWEEN 29 AND 64),
  account_number bytea CONSTRAINT bank_account_version_account_number_size
    CHECK (octet_length(account_number) BETWEEN 29 AND 64),
  roll_number bytea CONSTRAINT bank_account_version_roll_number_size
    CHECK (octet_length(roll_number) BETWEEN 29 AND 128),
  key_version integer CONSTRAINT bank_account_version_key_version CHECK (key_version >= 1),
  account_last4 text CONSTRAINT bank_account_version_last4 CHECK (account_last4 ~ '^[0-9]{4}$'),
  fingerprint bytea CONSTRAINT bank_account_version_fingerprint_size
    CHECK (octet_length(fingerprint) = 32),
  cop_result text NOT NULL DEFAULT 'not_checked' CONSTRAINT bank_account_version_cop_result_check
    CHECK (cop_result IN ('match', 'close_match', 'no_match', 'not_checked', 'unavailable')),
  cop_name bytea CONSTRAINT bank_account_version_cop_name_size
    CHECK (octet_length(cop_name) BETWEEN 29 AND 512),
  status text NOT NULL DEFAULT 'proposed' CONSTRAINT bank_account_version_status_check
    CHECK (status IN ('proposed', 'approved', 'rejected', 'withdrawn')),
  proposed_by uuid NOT NULL,
  proposed_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz,
  active_from timestamptz,
  closed_by uuid,
  closed_at timestamptz,
  close_reason text CONSTRAINT bank_account_version_close_reason_check
    CHECK (close_reason IN ('entered_in_error', 'not_verified', 'payee_did_not_ask',
                            'suspected_fraud')),
  details_deleted_at timestamptz,
  UNIQUE (tenant_id, id),
  -- The details are all there, or all deleted at a time on record.
  CONSTRAINT bank_account_version_details CHECK (
    (details_deleted_at IS NULL) = (account_name IS NOT NULL)
    AND (details_deleted_at IS NULL) = (sort_code IS NOT NULL)
    AND (details_deleted_at IS NULL) = (account_number IS NOT NULL)
    AND (details_deleted_at IS NULL) = (key_version IS NOT NULL)
    AND (details_deleted_at IS NULL) = (account_last4 IS NOT NULL)
    AND (details_deleted_at IS NULL) = (fingerprint IS NOT NULL)
    AND (details_deleted_at IS NULL OR (roll_number IS NULL AND cop_name IS NULL))),
  -- A returned name is kept for a close match alone.
  CONSTRAINT bank_account_version_cop_name CHECK (cop_name IS NULL OR cop_result = 'close_match'),
  CONSTRAINT bank_account_version_approved CHECK (
    (approved_at IS NULL) = (active_from IS NULL)
    AND (status <> 'approved' OR approved_at IS NOT NULL)
    AND (approved_at IS NULL OR status IN ('approved', 'withdrawn'))
    AND active_from >= approved_at),
  CONSTRAINT bank_account_version_closed CHECK (
    (status IN ('rejected', 'withdrawn')) = (closed_at IS NOT NULL)
    AND (closed_at IS NULL) = (closed_by IS NULL)
    AND (status = 'withdrawn') = (close_reason IS NOT NULL)),
  FOREIGN KEY (tenant_id, payee_party_id) REFERENCES party.party (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, proposed_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, closed_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX bank_account_version_payee
  ON finance.bank_account_version (tenant_id, payee_party_id, proposed_at DESC);
CREATE INDEX bank_account_version_fingerprint
  ON finance.bank_account_version (tenant_id, fingerprint) WHERE fingerprint IS NOT NULL;
-- A payee has one change waiting to be decided at a time.
CREATE UNIQUE INDEX bank_account_version_one_proposed
  ON finance.bank_account_version (tenant_id, payee_party_id) WHERE status = 'proposed';
SELECT app.enable_tenant_rls('finance.bank_account_version');
SELECT app.deny_command('finance.bank_account_version', 'DELETE');
-- Erased is final (ADR 0027): nothing is entered for, or changed on, an erased payee.
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE ON finance.bank_account_version
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('payee_party_id');

-- The version a payee is paid to now: the approved version whose
-- cooling-off period ended most recently. Reads as the caller.
CREATE FUNCTION finance.active_bank_account_version(payee uuid)
  RETURNS uuid
  LANGUAGE sql
  STABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT v.id
    FROM finance.bank_account_version v
   WHERE v.tenant_id = app.current_tenant_id() AND v.payee_party_id = payee
     AND v.status = 'approved' AND v.active_from <= pg_catalog.now()
   ORDER BY v.active_from DESC, v.id
   LIMIT 1;
END;
REVOKE ALL ON FUNCTION finance.active_bank_account_version(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.active_bank_account_version(uuid) TO app_api;

-- The engine's link from an approval request to the version it is about
-- (migration 0094). One request for each version.
CREATE TABLE finance.bank_account_version_approval (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL,
  approval_request_id uuid NOT NULL,
  definition_key text NOT NULL DEFAULT 'finance.bank_details'
    CONSTRAINT bank_account_version_approval_key CHECK (definition_key = 'finance.bank_details'),
  step_id text NOT NULL DEFAULT 'approve_change'
    CONSTRAINT bank_account_version_approval_step CHECK (step_id = 'approve_change'),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, version_id),
  UNIQUE (tenant_id, approval_request_id),
  FOREIGN KEY (tenant_id, version_id)
    REFERENCES finance.bank_account_version (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, approval_request_id, definition_key, step_id)
    REFERENCES app.approval_request (tenant_id, id, definition_key, step_id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('finance.bank_account_version_approval');
SELECT app.deny_command('finance.bank_account_version_approval', 'UPDATE');
SELECT app.deny_command('finance.bank_account_version_approval', 'DELETE');

-- How each approver verified a change, from a fixed list (ADR 0043). The
-- email, letter or portal account that asked for the change is never one.
-- result_seen records that the approver saw a Confirmation of Payee result
-- that was not a match.
CREATE TABLE finance.bank_account_verification (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL,
  verified_by uuid NOT NULL,
  method text NOT NULL CONSTRAINT bank_account_verification_method_check
    CHECK (method IN ('phone_on_record', 'in_person', 'existing_portal_account')),
  result_seen boolean NOT NULL DEFAULT false,
  verified_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT bank_account_verification_once UNIQUE (tenant_id, version_id, verified_by),
  FOREIGN KEY (tenant_id, version_id)
    REFERENCES finance.bank_account_version (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, verified_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('finance.bank_account_verification');
SELECT app.deny_command('finance.bank_account_verification', 'UPDATE');
SELECT app.deny_command('finance.bank_account_verification', 'DELETE');

-- A new version is proposed by the member of this session, who has signed
-- in again in the last 5 minutes. The database sets everything but the
-- payee and the details.
CREATE FUNCTION finance.check_bank_account_version_insert()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.proposed_by IS DISTINCT FROM finance.acting_member(true) THEN
    RAISE EXCEPTION 'Only the member of this session can enter bank details.'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'finance_actor';
  END IF;
  NEW.status := 'proposed';
  NEW.proposed_at := pg_catalog.now();
  NEW.cop_result := 'not_checked';
  NEW.cop_name := NULL;
  NEW.approved_at := NULL;
  NEW.active_from := NULL;
  NEW.closed_by := NULL;
  NEW.closed_at := NULL;
  NEW.close_reason := NULL;
  NEW.details_deleted_at := NULL;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_bank_account_version_insert BEFORE INSERT ON finance.bank_account_version
  FOR EACH ROW EXECUTE FUNCTION finance.check_bank_account_version_insert();

-- What may change on a version, and when.
CREATE FUNCTION finance.check_bank_account_version_update()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  request record;
  actor uuid;
BEGIN
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF (NEW.tenant_id, NEW.id, NEW.payee_party_id, NEW.proposed_by, NEW.proposed_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.payee_party_id, OLD.proposed_by, OLD.proposed_at) THEN
    RAISE EXCEPTION 'A version keeps its payee and who entered it.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_fixed';
  END IF;

  -- Deleting the details keeps the row with its ids, status and codes.
  IF OLD.details_deleted_at IS NULL AND NEW.account_number IS NULL THEN
    IF OLD.status NOT IN ('rejected', 'withdrawn') OR NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'Only a rejected or withdrawn version can have its details deleted.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_details_kept';
    END IF;
    NEW.account_name := NULL;
    NEW.sort_code := NULL;
    NEW.roll_number := NULL;
    NEW.key_version := NULL;
    NEW.account_last4 := NULL;
    NEW.fingerprint := NULL;
    NEW.cop_name := NULL;
    NEW.details_deleted_at := pg_catalog.now();
    RETURN NEW;
  END IF;
  IF (NEW.account_name, NEW.sort_code, NEW.account_number, NEW.roll_number, NEW.key_version,
      NEW.account_last4, NEW.fingerprint, NEW.details_deleted_at)
     IS DISTINCT FROM
     (OLD.account_name, OLD.sort_code, OLD.account_number, OLD.roll_number, OLD.key_version,
      OLD.account_last4, OLD.fingerprint, OLD.details_deleted_at) THEN
    RAISE EXCEPTION 'The details of a version never change. Enter a new version instead.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_fixed';
  END IF;
  IF (NEW.cop_result, NEW.cop_name) IS DISTINCT FROM (OLD.cop_result, OLD.cop_name)
     AND (OLD.status <> 'proposed' OR NEW.status <> 'proposed') THEN
    RAISE EXCEPTION 'A Confirmation of Payee result is recorded only while the change waits.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_cop_open';
  END IF;

  IF NEW.status = OLD.status THEN
    IF (NEW.approved_at, NEW.active_from, NEW.closed_by, NEW.closed_at, NEW.close_reason)
       IS DISTINCT FROM
       (OLD.approved_at, OLD.active_from, OLD.closed_by, OLD.closed_at, OLD.close_reason) THEN
      RAISE EXCEPTION 'Only a change of status sets when a version was approved or closed.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_fixed';
    END IF;
    RETURN NEW;
  END IF;

  actor := finance.acting_member(false);
  SELECT r.status, r.requested_by INTO request
    FROM finance.bank_account_version_approval l
    JOIN app.approval_request r ON r.tenant_id = l.tenant_id AND r.id = l.approval_request_id
   WHERE l.tenant_id = NEW.tenant_id AND l.version_id = NEW.id;

  IF OLD.status = 'proposed' AND NEW.status = 'approved' THEN
    IF request.status IS DISTINCT FROM 'approved' THEN
      RAISE EXCEPTION 'A version is approved only once its approval request is.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_approval_needed';
    END IF;
    IF EXISTS (
      SELECT FROM finance.bank_account_version_approval l
        JOIN app.approval_decision d
          ON d.tenant_id = l.tenant_id AND d.request_id = l.approval_request_id
       WHERE l.tenant_id = NEW.tenant_id AND l.version_id = NEW.id AND d.outcome = 'approve'
         AND NOT EXISTS (SELECT FROM finance.bank_account_verification v
                          WHERE v.tenant_id = d.tenant_id AND v.version_id = NEW.id
                            AND v.verified_by = d.decided_by)) THEN
      RAISE EXCEPTION 'Each approver must record how they verified the change.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_verification_needed';
    END IF;
    NEW.approved_at := pg_catalog.now();
    NEW.active_from := finance.add_working_days(NEW.approved_at, 3);
    NEW.closed_by := NULL;
    NEW.closed_at := NULL;
    NEW.close_reason := NULL;
  ELSIF OLD.status = 'proposed' AND NEW.status = 'rejected' THEN
    IF request.status IS DISTINCT FROM 'rejected' THEN
      RAISE EXCEPTION 'A version is rejected only once its approval request is.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_approval_needed';
    END IF;
    NEW.closed_by := actor;
    NEW.closed_at := pg_catalog.now();
    NEW.close_reason := NULL;
  ELSIF OLD.status = 'proposed' AND NEW.status = 'withdrawn' THEN
    -- With a request, only its own withdrawal withdraws the version; a
    -- version nobody asked approval for is withdrawn by whoever entered it.
    IF (request.status IS NOT NULL AND request.status <> 'withdrawn')
       OR (request.status IS NULL AND actor <> OLD.proposed_by) THEN
      RAISE EXCEPTION 'A waiting version is withdrawn by withdrawing its approval request.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_approval_needed';
    END IF;
    NEW.closed_by := actor;
    NEW.closed_at := pg_catalog.now();
  ELSIF OLD.status = 'approved' AND NEW.status = 'withdrawn' THEN
    -- Anyone who may approve can stop a version during its cooling-off period.
    IF OLD.active_from <= pg_catalog.now() THEN
      RAISE EXCEPTION 'A version can be stopped only during its cooling-off period.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_cooling_off_over';
    END IF;
    NEW.closed_by := actor;
    NEW.closed_at := pg_catalog.now();
    NEW.approved_at := OLD.approved_at;
    NEW.active_from := OLD.active_from;
  ELSE
    RAISE EXCEPTION 'A version cannot go from % to %.', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_transition';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_bank_account_version_update BEFORE UPDATE ON finance.bank_account_version
  FOR EACH ROW EXECUTE FUNCTION finance.check_bank_account_version_update();

GRANT SELECT,
      INSERT (tenant_id, id, payee_party_id, account_name, sort_code, account_number, roll_number,
              key_version, account_last4, fingerprint, proposed_by),
      UPDATE (status, close_reason, cop_result, cop_name, account_number)
   ON finance.bank_account_version TO app_api;

-- The request for a version is made by whoever entered it, so the engine's
-- own rule, that a requester never approves, keeps them from approving
-- their own change.
CREATE FUNCTION finance.check_bank_account_version_approval()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  -- A version or request this session cannot see is left to row-level
  -- security and the foreign keys to refuse, as app.check_approval_link()
  -- leaves it.
  IF NOT EXISTS (SELECT FROM finance.bank_account_version v
                  WHERE v.tenant_id = NEW.tenant_id AND v.id = NEW.version_id)
     OR NOT EXISTS (SELECT FROM app.approval_request r
                     WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.approval_request_id) THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT FROM finance.bank_account_version v
      JOIN app.approval_request r ON r.tenant_id = v.tenant_id AND r.id = NEW.approval_request_id
     WHERE v.tenant_id = NEW.tenant_id AND v.id = NEW.version_id
       AND v.status = 'proposed' AND r.requested_by = v.proposed_by) THEN
    RAISE EXCEPTION 'The approval of a version is asked for by whoever entered it, while it waits.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_approval_requester';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_approval_link BEFORE INSERT ON finance.bank_account_version_approval
  FOR EACH ROW EXECUTE FUNCTION app.check_approval_link();
CREATE TRIGGER check_bank_account_version_approval
  BEFORE INSERT ON finance.bank_account_version_approval
  FOR EACH ROW EXECUTE FUNCTION finance.check_bank_account_version_approval();
GRANT SELECT, INSERT (tenant_id, version_id, approval_request_id)
   ON finance.bank_account_version_approval TO app_api;

-- A verification is the session member's own, of a waiting version that
-- someone else entered.
CREATE FUNCTION finance.check_bank_account_verification()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.verified_by IS DISTINCT FROM finance.acting_member(true) THEN
    RAISE EXCEPTION 'Only the member of this session can record a verification.'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'finance_actor';
  END IF;
  IF NOT EXISTS (SELECT FROM finance.bank_account_version v
                  WHERE v.tenant_id = NEW.tenant_id AND v.id = NEW.version_id
                    AND v.status = 'proposed' AND v.proposed_by <> NEW.verified_by) THEN
    RAISE EXCEPTION 'A verification is of a waiting version that someone else entered.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_verification_open';
  END IF;
  NEW.verified_at := pg_catalog.now();
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_bank_account_verification BEFORE INSERT ON finance.bank_account_verification
  FOR EACH ROW EXECUTE FUNCTION finance.check_bank_account_verification();
GRANT SELECT, INSERT (tenant_id, version_id, verified_by, method, result_seen)
   ON finance.bank_account_verification TO app_api;
