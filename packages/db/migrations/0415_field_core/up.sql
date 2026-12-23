-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0415, up: the field schema (ADR 0016, ADR 0080): the phones
-- members use without a signal, the records they took out on them, and what
-- they sent back. Lists and caps copy modules/field/src/contracts;
-- test/field/contracts.test.ts reads them back.
--
-- - field.setting: one row per tenant, what its phones may do.
-- - field.device: a phone a member set up. It belongs to that membership.
-- - field.packet: one record taken out on one phone. base holds a digest of
--   each answer as it was taken out, never the answer.
-- - field.submission: what the phone sent back for a packet, once. answers
--   holds the phone's answers only while a clash waits for a person, and is
--   emptied when it is settled.
--
-- A packet and a submission name the record by its kind and id, which the
-- tool that owns it understands; no foreign key reaches into another
-- module's schema. subject_party_id is the party the record is about, for
-- subject access, erasure and merges.
--
-- The migration writes no audit event, and no trigger does: the server
-- writes them with the actor from the session (rule 4).

CREATE SCHEMA field AUTHORIZATION migrator;
REVOKE ALL ON SCHEMA field FROM PUBLIC;
GRANT USAGE ON SCHEMA field TO app_api, app_worker, app_warehouse;

CREATE TABLE field.setting (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hold_days smallint NOT NULL DEFAULT 7 CHECK (hold_days BETWEEN 1 AND 14),
  lock_minutes smallint NOT NULL DEFAULT 10 CHECK (lock_minutes BETWEEN 1 AND 30),
  passcode_tries smallint NOT NULL DEFAULT 10 CHECK (passcode_tries BETWEEN 5 AND 10),
  photos boolean NOT NULL DEFAULT true,
  kinds_off text[] NOT NULL DEFAULT '{}' CHECK (cardinality(kinds_off) <= 50
    AND array_position(kinds_off, NULL) IS NULL
    AND array_to_string(kinds_off, ' ') ~ '^([a-z]+\.[a-z_]+( |$))*$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT setting_once UNIQUE (tenant_id),
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('field.setting');
SELECT app.deny_command('field.setting', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON field.setting
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON field.setting
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- A phone stays with its member, and once stopped it stays stopped.
CREATE FUNCTION field.check_device()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.stopped_at IS NOT NULL THEN
    RAISE EXCEPTION 'A stopped phone never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.stopped_by IS NOT NULL THEN
    NEW.stopped_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;

CREATE TABLE field.device (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  membership_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80
    AND name !~ '[[:cntrl:]]' AND name = btrim(name)),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  stopped_at timestamptz,
  stopped_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, membership_id),
  CONSTRAINT device_stopped CHECK ((stopped_at IS NULL) = (stopped_by IS NULL)),
  FOREIGN KEY (tenant_id, membership_id)
    REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, stopped_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX device_membership ON field.device (tenant_id, membership_id);
SELECT app.enable_tenant_rls('field.device');
SELECT app.deny_command('field.device', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON field.device
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER check_device BEFORE UPDATE ON field.device
  FOR EACH ROW EXECUTE FUNCTION field.check_device();

-- Nothing about an erased party is ever kept again: the column the trigger
-- names may only be emptied.
CREATE FUNCTION field.keep_erased_work()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF pg_catalog.to_jsonb(NEW) -> TG_ARGV[0] <> '{}'
     AND NEW.subject_party_id IS NOT NULL
     AND party.is_erased(NEW.tenant_id, NEW.subject_party_id) THEN
    RAISE EXCEPTION 'An erased party''s data never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;

CREATE TABLE field.packet (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  record_kind text NOT NULL CHECK (record_kind ~ '^[a-z]+\.[a-z_]+$'
    AND char_length(record_kind) <= 80),
  record_id uuid NOT NULL,
  subject_party_id uuid,
  base jsonb NOT NULL CHECK (jsonb_typeof(base) = 'object' AND octet_length(base::text) <= 40000
    AND NOT jsonb_path_exists(base, '$.* ? (@.type() != "string"
      || !(@ like_regex "^[A-Za-z0-9_-]{43}$"))')),
  expires_at timestamptz NOT NULL,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT packet_expiry CHECK (expires_at > created_at),
  FOREIGN KEY (tenant_id, device_id, membership_id)
    REFERENCES field.device (tenant_id, id, membership_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, subject_party_id) REFERENCES party.party (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX packet_device ON field.packet (tenant_id, device_id) WHERE closed_at IS NULL;
CREATE INDEX packet_membership ON field.packet (tenant_id, membership_id, created_at DESC);
CREATE INDEX packet_record ON field.packet (tenant_id, record_id);
CREATE INDEX packet_subject ON field.packet (tenant_id, subject_party_id);
SELECT app.enable_tenant_rls('field.packet');
SELECT app.deny_command('field.packet', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON field.packet
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF subject_party_id ON field.packet
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('subject_party_id');
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE OF base ON field.packet
  FOR EACH ROW EXECUTE FUNCTION field.keep_erased_work('base');

-- What was sent is settled once. Settling it empties the answers, which are
-- on the record by then or were not wanted, and takes the database's time.
CREATE FUNCTION field.check_submission()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.status <> 'waiting'
     AND (NEW.status, NEW.answers, NEW.clashed, NEW.kept_phone, NEW.rewritten, NEW.settled_by)
         IS DISTINCT FROM (OLD.status, OLD.answers, OLD.clashed, OLD.kept_phone, OLD.rewritten,
                           OLD.settled_by) THEN
    RAISE EXCEPTION 'What was sent is settled once.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF OLD.status = 'waiting' AND NEW.status <> 'waiting' THEN
    NEW.settled_at := pg_catalog.now();
    NEW.answers := '{}';
  END IF;
  RETURN NEW;
END
$function$;

CREATE TABLE field.submission (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  packet_id uuid NOT NULL,
  device_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  -- The phone's own id for this send, so a repeat is told from a second one.
  send_id uuid NOT NULL,
  record_kind text NOT NULL CHECK (record_kind ~ '^[a-z]+\.[a-z_]+$'
    AND char_length(record_kind) <= 80),
  record_id uuid NOT NULL,
  subject_party_id uuid,
  status text NOT NULL CHECK (status IN ('applied', 'waiting', 'discarded')),
  answers jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(answers) = 'object'
    AND octet_length(answers::text) <= 200000),
  changed text[] NOT NULL DEFAULT '{}' CHECK (cardinality(changed) <= 200),
  clashed text[] NOT NULL DEFAULT '{}' CHECK (clashed <@ changed),
  -- How each clash was settled: with the phone's answer, with one written
  -- there and then, or, in neither list, with the record's.
  kept_phone text[] NOT NULL DEFAULT '{}' CHECK (kept_phone <@ clashed),
  rewritten text[] NOT NULL DEFAULT '{}'
    CHECK (rewritten <@ clashed AND NOT rewritten && kept_phone),
  photo_count smallint NOT NULL DEFAULT 0 CHECK (photo_count BETWEEN 0 AND 50),
  captured_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  settled_by uuid,
  UNIQUE (tenant_id, id),
  CONSTRAINT submission_once UNIQUE (tenant_id, packet_id),
  CONSTRAINT submission_waiting CHECK (
    CASE status WHEN 'waiting' THEN cardinality(clashed) > 0 AND settled_at IS NULL
                                    AND settled_by IS NULL
                ELSE answers = '{}' END),
  FOREIGN KEY (tenant_id, packet_id) REFERENCES field.packet (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, device_id, membership_id)
    REFERENCES field.device (tenant_id, id, membership_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, subject_party_id) REFERENCES party.party (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, settled_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX submission_created ON field.submission (tenant_id, created_at DESC, id DESC);
CREATE INDEX submission_membership
  ON field.submission (tenant_id, membership_id, created_at DESC, id DESC);
CREATE INDEX submission_waiting ON field.submission (tenant_id, created_at)
  WHERE status = 'waiting';
CREATE INDEX submission_record ON field.submission (tenant_id, record_id);
CREATE INDEX submission_subject ON field.submission (tenant_id, subject_party_id);
SELECT app.enable_tenant_rls('field.submission');
SELECT app.deny_command('field.submission', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON field.submission
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER check_submission BEFORE UPDATE ON field.submission
  FOR EACH ROW EXECUTE FUNCTION field.check_submission();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF subject_party_id
  ON field.submission
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('subject_party_id');
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE OF answers ON field.submission
  FOR EACH ROW EXECUTE FUNCTION field.keep_erased_work('answers');

GRANT SELECT,
      INSERT (tenant_id, hold_days, lock_minutes, passcode_tries, photos, kinds_off, updated_by),
      UPDATE (hold_days, lock_minutes, passcode_tries, photos, kinds_off, updated_by)
   ON field.setting TO app_api;
GRANT SELECT, INSERT (tenant_id, membership_id, name), UPDATE (last_seen_at, stopped_by)
   ON field.device TO app_api;
GRANT SELECT,
      INSERT (tenant_id, id, device_id, membership_id, record_kind, record_id, subject_party_id,
              base, expires_at),
      UPDATE (subject_party_id, base, closed_at)
   ON field.packet TO app_api;
GRANT SELECT,
      INSERT (tenant_id, packet_id, device_id, membership_id, send_id, record_kind, record_id,
              subject_party_id, status, answers, changed, clashed, photo_count, captured_at),
      UPDATE (subject_party_id, status, answers, clashed, kept_phone, rewritten, settled_by)
   ON field.submission TO app_api;

-- app_worker reads for subject access, and on erasure closes the packets
-- and drops the waiting answers about the party.
GRANT SELECT ON field.setting, field.device, field.packet, field.submission TO app_worker;
GRANT UPDATE (base, closed_at) ON field.packet TO app_worker;
GRANT UPDATE (status, answers) ON field.submission TO app_worker;

-- The warehouse gets what the data contract sends: never who sent it, on
-- which phone, or about which record.
GRANT SELECT (tenant_id, id, record_kind, status, clashed, photo_count, captured_at, created_at,
              settled_at)
  ON field.submission TO app_warehouse;
