-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0491, up: the work volunteers do (ADR 0076): shifts and who has
-- a place on them, the hours given, the expenses claimed, and the emailed
-- reminders about checks and training that lapse.
--
-- Hours and claims are a volunteer's own to log on the portal or a member's
-- to log for them. A member confirms hours. A member checks a claim and asks
-- for approval through app.approval_request (ADR 0038), so whoever checks a
-- claim never approves it. Nothing here pays anyone: a member records that a
-- claim was paid, and how, outside Fairfold (ADR 0041).

CREATE TABLE volunteers.shift (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id uuid NOT NULL,
  -- Shifts made together, such as every Tuesday for six weeks.
  series_id uuid,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  place text NOT NULL DEFAULT '' CHECK (char_length(place) <= 200)
    CONSTRAINT shift_place_text CHECK (place = '' OR place !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000)
    CONSTRAINT shift_note_text CHECK (note = '' OR note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  places integer NOT NULL CHECK (places BETWEEN 1 AND 1000),
  -- Whether volunteers active in the role may take a place on the portal.
  self_booking boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT shift_length CHECK (
    ends_at > starts_at AND ends_at <= starts_at + interval '72 hours'),
  FOREIGN KEY (tenant_id, role_id) REFERENCES volunteers.role (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX shift_created_by ON volunteers.shift (tenant_id, created_by);
CREATE INDEX shift_updated_by ON volunteers.shift (tenant_id, updated_by);
SELECT app.enable_tenant_rls('volunteers.shift');
CREATE TRIGGER set_created_at BEFORE INSERT ON volunteers.shift
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON volunteers.shift
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX shift_starts ON volunteers.shift (tenant_id, starts_at, id);
CREATE INDEX shift_role ON volunteers.shift (tenant_id, role_id, starts_at);
CREATE INDEX shift_series ON volunteers.shift (tenant_id, series_id) WHERE series_id IS NOT NULL;
SELECT app.deny_command('volunteers.shift', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, role_id, series_id, starts_at, ends_at, place, note, places, self_booking,
              created_by, updated_by),
      UPDATE (starts_at, ends_at, place, note, places, self_booking, status, updated_by)
   ON volunteers.shift TO app_api;
GRANT SELECT ON volunteers.shift TO app_worker;

-- A volunteer's place on a shift. Someone who gives a place up and takes it
-- again keeps one row.
CREATE TABLE volunteers.booking (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_id uuid NOT NULL,
  volunteer_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'booked'
    CHECK (status IN ('booked', 'cancelled', 'attended', 'missed')),
  source text NOT NULL CHECK (source IN ('portal', 'staff')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, shift_id, volunteer_id),
  FOREIGN KEY (tenant_id, shift_id) REFERENCES volunteers.shift (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, volunteer_id) REFERENCES volunteers.volunteer (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX booking_created_by ON volunteers.booking (tenant_id, created_by);
CREATE INDEX booking_updated_by ON volunteers.booking (tenant_id, updated_by);
SELECT app.enable_tenant_rls('volunteers.booking');
CREATE TRIGGER set_created_at BEFORE INSERT ON volunteers.booking
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON volunteers.booking
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX booking_volunteer ON volunteers.booking (tenant_id, volunteer_id, status);
SELECT app.deny_command('volunteers.booking', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, shift_id, volunteer_id, source, created_by, updated_by),
      UPDATE (volunteer_id, status, source, updated_by)
   ON volunteers.booking TO app_api;
GRANT SELECT, UPDATE (status) ON volunteers.booking TO app_worker;

CREATE TABLE volunteers.hours (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  volunteer_id uuid NOT NULL,
  role_id uuid NOT NULL,
  -- The place on a shift these hours came from, if any.
  booking_id uuid,
  worked_on date NOT NULL,
  minutes integer NOT NULL CHECK (minutes BETWEEN 1 AND 1440),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500)
    CONSTRAINT hours_note_text CHECK (note = '' OR note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  status text NOT NULL DEFAULT 'logged' CHECK (status IN ('logged', 'confirmed', 'returned')),
  -- What the member asked when they sent it back.
  return_note text NOT NULL DEFAULT '' CHECK (char_length(return_note) <= 500)
    CONSTRAINT hours_return_note_text CHECK (return_note = '' OR return_note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  decided_at timestamptz,
  decided_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT hours_decided CHECK (
    (status = 'logged') = (decided_at IS NULL) AND (decided_at IS NULL) = (decided_by IS NULL)),
  FOREIGN KEY (tenant_id, volunteer_id) REFERENCES volunteers.volunteer (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, role_id) REFERENCES volunteers.role (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, booking_id) REFERENCES volunteers.booking (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, decided_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX hours_created_by ON volunteers.hours (tenant_id, created_by);
CREATE INDEX hours_updated_by ON volunteers.hours (tenant_id, updated_by);
SELECT app.enable_tenant_rls('volunteers.hours');
CREATE TRIGGER set_created_at BEFORE INSERT ON volunteers.hours
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON volunteers.hours
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX hours_volunteer ON volunteers.hours (tenant_id, volunteer_id, worked_on DESC);
CREATE INDEX hours_role ON volunteers.hours (tenant_id, role_id, worked_on);
CREATE INDEX hours_worked_on ON volunteers.hours (tenant_id, worked_on DESC, id);
CREATE INDEX hours_to_confirm ON volunteers.hours (tenant_id, worked_on) WHERE status = 'logged';
CREATE UNIQUE INDEX hours_booking ON volunteers.hours (tenant_id, booking_id)
  WHERE booking_id IS NOT NULL;
CREATE INDEX hours_decided_by ON volunteers.hours (tenant_id, decided_by)
  WHERE decided_by IS NOT NULL;
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON volunteers.hours
  FOR EACH ROW EXECUTE FUNCTION
    volunteers.keep_erased('{"note": "", "return_note": ""}', 'volunteer_id');
GRANT SELECT, DELETE,
      INSERT (tenant_id, volunteer_id, role_id, booking_id, worked_on, minutes, note, status,
              decided_at, decided_by, created_by, updated_by),
      UPDATE (volunteer_id, role_id, worked_on, minutes, note, status, return_note, decided_at,
              decided_by, updated_by)
   ON volunteers.hours TO app_api;
GRANT SELECT, UPDATE (note, return_note) ON volunteers.hours TO app_worker;

-- A claim for what volunteering cost someone. Its total is the sum of its
-- lines, written with them.
CREATE TABLE volunteers.expense_claim (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  volunteer_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'claimed'
    CHECK (status IN ('claimed', 'returned', 'asked', 'approved', 'refused', 'paid', 'withdrawn')),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  total_minor bigint NOT NULL CHECK (total_minor BETWEEN 1 AND 100000000000),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000)
    CONSTRAINT expense_claim_note_text CHECK (note = '' OR note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  return_note text NOT NULL DEFAULT '' CHECK (char_length(return_note) <= 500)
    CONSTRAINT expense_claim_return_note_text CHECK (return_note = '' OR return_note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- The sign-off, from when a member who checked the claim asks for it.
  approval_request_id uuid,
  definition_key text NOT NULL DEFAULT 'volunteers.expense_claim'
    CONSTRAINT expense_claim_approval_key CHECK (definition_key = 'volunteers.expense_claim'),
  step_id text NOT NULL DEFAULT 'approve_claim'
    CONSTRAINT expense_claim_approval_step CHECK (step_id = 'approve_claim'),
  paid_on date,
  paid_by uuid,
  paid_reference text NOT NULL DEFAULT '' CHECK (char_length(paid_reference) <= 60)
    CONSTRAINT expense_claim_paid_reference_text CHECK (paid_reference = '' OR paid_reference !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, approval_request_id),
  CONSTRAINT expense_claim_asked CHECK (
    (status IN ('asked', 'approved', 'refused', 'paid')) = (approval_request_id IS NOT NULL)),
  CONSTRAINT expense_claim_paid CHECK (
    (status = 'paid') = (paid_on IS NOT NULL) AND (paid_on IS NULL) = (paid_by IS NULL)),
  FOREIGN KEY (tenant_id, volunteer_id) REFERENCES volunteers.volunteer (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, approval_request_id, definition_key, step_id)
    REFERENCES app.approval_request (tenant_id, id, definition_key, step_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, paid_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX expense_claim_created_by ON volunteers.expense_claim (tenant_id, created_by);
CREATE INDEX expense_claim_updated_by ON volunteers.expense_claim (tenant_id, updated_by);
SELECT app.enable_tenant_rls('volunteers.expense_claim');
CREATE TRIGGER set_created_at BEFORE INSERT ON volunteers.expense_claim
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON volunteers.expense_claim
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX expense_claim_volunteer
  ON volunteers.expense_claim (tenant_id, volunteer_id, created_at DESC);
CREATE INDEX expense_claim_status ON volunteers.expense_claim (tenant_id, status, created_at DESC, id);
CREATE INDEX expense_claim_paid_by ON volunteers.expense_claim (tenant_id, paid_by)
  WHERE paid_by IS NOT NULL;
SELECT app.deny_command('volunteers.expense_claim', 'DELETE');

-- Once sign-off is asked for, what is claimed is fixed; a paid, refused or
-- withdrawn claim is finished.
CREATE FUNCTION volunteers.check_claim_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.status IN ('asked', 'approved', 'refused', 'paid', 'withdrawn')
     AND (NEW.total_minor, NEW.currency) IS DISTINCT FROM (OLD.total_minor, OLD.currency) THEN
    RAISE EXCEPTION 'A claim that was asked for keeps its amount.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'expense_claim_fixed';
  END IF;
  IF OLD.status IN ('refused', 'paid', 'withdrawn') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'A finished claim keeps its status.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'expense_claim_finished';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_claim_change BEFORE UPDATE ON volunteers.expense_claim
  FOR EACH ROW EXECUTE FUNCTION volunteers.check_claim_change();
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON volunteers.expense_claim
  FOR EACH ROW EXECUTE FUNCTION
    volunteers.keep_erased('{"note": "", "return_note": ""}', 'volunteer_id');
GRANT SELECT,
      INSERT (tenant_id, volunteer_id, currency, total_minor, note, created_by, updated_by),
      UPDATE (volunteer_id, status, currency, total_minor, note, return_note, approval_request_id,
              paid_on, paid_by, paid_reference, updated_by)
   ON volunteers.expense_claim TO app_api;
GRANT SELECT, UPDATE (note, return_note) ON volunteers.expense_claim TO app_worker;

CREATE TABLE volunteers.expense_item (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id uuid NOT NULL,
  kind_id uuid NOT NULL,
  position integer NOT NULL CHECK (position BETWEEN 0 AND 100),
  spent_on date NOT NULL,
  detail text NOT NULL DEFAULT '' CHECK (char_length(detail) <= 200)
    CONSTRAINT expense_item_detail_text CHECK (detail = '' OR detail !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- How many of the kind's unit, such as miles, for a kind with a rate.
  quantity integer CHECK (quantity BETWEEN 1 AND 100000),
  amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 100000000000),
  -- Whether a member has seen the receipt.
  receipt_seen boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, claim_id) REFERENCES volunteers.expense_claim (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, kind_id) REFERENCES volunteers.list_item (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX expense_item_claim ON volunteers.expense_item (tenant_id, claim_id, position);
CREATE INDEX expense_item_kind ON volunteers.expense_item (tenant_id, kind_id);
CREATE INDEX expense_item_created_by ON volunteers.expense_item (tenant_id, created_by);
SELECT app.enable_tenant_rls('volunteers.expense_item');
CREATE TRIGGER set_created_at BEFORE INSERT ON volunteers.expense_item
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
-- A claim's lines change only while it is with the volunteer or being
-- checked, and never once its person is erased. The worker may clear a
-- line's detail at any time, for erasure. A claim the caller cannot see is
-- left to row-level security and the foreign key.
CREATE FUNCTION volunteers.check_item_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  item volunteers.expense_item;
  claim_status text;
  person uuid;
BEGIN
  item := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  IF TG_OP = 'UPDATE' AND NEW.detail = ''
     AND pg_catalog.to_jsonb(NEW) - 'detail' = pg_catalog.to_jsonb(OLD) - 'detail' THEN
    RETURN NEW;
  END IF;
  SELECT c.status, v.person_id INTO claim_status, person
    FROM volunteers.expense_claim AS c
    JOIN volunteers.volunteer AS v ON v.tenant_id = c.tenant_id AND v.id = c.volunteer_id
   WHERE c.tenant_id = item.tenant_id AND c.id = item.claim_id;
  IF claim_status NOT IN ('claimed', 'returned') THEN
    RAISE EXCEPTION 'A claim that was asked for keeps its lines.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'expense_item_fixed';
  END IF;
  IF person IS NOT NULL AND party.is_erased(item.tenant_id, person) THEN
    RAISE EXCEPTION 'An erased party''s data never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN item;
END
$function$;
CREATE TRIGGER check_item_change BEFORE INSERT OR UPDATE OR DELETE ON volunteers.expense_item
  FOR EACH ROW EXECUTE FUNCTION volunteers.check_item_change();
GRANT SELECT, DELETE,
      INSERT (tenant_id, claim_id, kind_id, position, spent_on, detail, quantity, amount_minor,
              receipt_seen, created_by),
      UPDATE (receipt_seen)
   ON volunteers.expense_item TO app_api;
GRANT SELECT, UPDATE (detail) ON volunteers.expense_item TO app_worker;

-- One email a day at most to each member who looks after volunteers, when a
-- check, training or another requirement will lapse soon or has lapsed. It
-- says how many and links to the list. It names nobody.
CREATE TABLE volunteers.reminder (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  day date NOT NULL,
  recipient_membership_id uuid NOT NULL,
  soon integer NOT NULL CHECK (soon >= 0),
  lapsed integer NOT NULL CHECK (lapsed >= 0),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'skipped', 'failed')),
  outcome_code text CHECK (outcome_code IN ('no_recipient', 'delivery_failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, recipient_membership_id, day),
  CONSTRAINT reminder_something CHECK (soon + lapsed > 0),
  CONSTRAINT reminder_outcome CHECK ((status IN ('pending', 'sent')) = (outcome_code IS NULL)),
  FOREIGN KEY (tenant_id, recipient_membership_id) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('volunteers.reminder');
CREATE TRIGGER set_created_at BEFORE INSERT ON volunteers.reminder
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON volunteers.reminder
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE POLICY deny_delete ON volunteers.reminder AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);
GRANT SELECT, INSERT (tenant_id, day, recipient_membership_id, soon, lapsed),
      UPDATE (status, outcome_code)
   ON volunteers.reminder TO app_worker;

SELECT pgboss.create_queue('platform.volunteers_fan_out.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('platform.volunteers_fan_out',
  '{"policy": "standard", "deadLetter": "platform.volunteers_fan_out.dead"}');
SELECT pgboss.create_queue('volunteers.reminder_scan.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('volunteers.reminder_scan',
  '{"policy": "standard", "deadLetter": "volunteers.reminder_scan.dead"}');
SELECT pgboss.create_queue('volunteers.reminder_send.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('volunteers.reminder_send',
  '{"policy": "exclusive", "deadLetter": "volunteers.reminder_send.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('platform.volunteers_fan_out.dead', 'platform'),
         ('platform.volunteers_fan_out', 'platform'),
         ('volunteers.reminder_scan.dead', 'tenant'), ('volunteers.reminder_scan', 'tenant'),
         ('volunteers.reminder_send.dead', 'tenant'), ('volunteers.reminder_send', 'tenant');
