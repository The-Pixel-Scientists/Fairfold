-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0304, up: money that comes back from a grant, and money moved
-- within one (issue 207).
--
-- - grants.variation gains a kind. A change alters the award as before. A
--   move keeps the award and moves money between the instalments not yet
--   sent. A writeback lowers the award by money the grantee will not need,
--   taken off instalments not yet sent, so the funder's commitment falls
--   with it. Each is asked for with a reason and approved as every
--   variation is (ADR 0038). What a variation is stays as it was asked.
-- - grants.repayment: money the grantee paid back, on the day it arrived,
--   with the funder's own reference for it if any. A repayment recorded in
--   error is voided, with who and when, never deleted, so the grant's
--   figures can always be traced. What is repaid is checked against what
--   was paid by the API.
--
-- The tenant's own under row-level security; tenant_id comes from
-- app.current_tenant_id() on insert.

ALTER TABLE grants.variation
  ADD COLUMN kind text NOT NULL DEFAULT 'change'
    CONSTRAINT variation_kind CHECK (kind IN ('change', 'move', 'writeback')),
  ADD CONSTRAINT variation_kind_amount CHECK (
    (kind <> 'move' OR award_after_minor = award_before_minor)
    AND (kind <> 'writeback' OR award_after_minor < award_before_minor));
GRANT INSERT (kind) ON grants.variation TO app_api;

CREATE OR REPLACE FUNCTION grants.check_variation_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.status <> 'requested' THEN
    RAISE EXCEPTION 'A settled variation does not change.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'variation_settled_fixed';
  END IF;
  IF (NEW.tenant_id, NEW.id, NEW.application_id, NEW.reason, NEW.award_before_minor,
      NEW.award_after_minor, NEW.payments, NEW.approval_request_id, NEW.created_at,
      NEW.created_by, NEW.kind)
       IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.application_id, OLD.reason, OLD.award_before_minor,
      OLD.award_after_minor, OLD.payments, OLD.approval_request_id, OLD.created_at,
      OLD.created_by, OLD.kind) THEN
    RAISE EXCEPTION 'A variation keeps what it asked for.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'variation_fixed';
  END IF;
  -- Settling is the change of status; the database sets when.
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.settled_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;

CREATE TABLE grants.repayment (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 100000000000),
  received_on date NOT NULL CHECK (received_on >= DATE '2000-01-01'),
  reference text
    CONSTRAINT repayment_reference_code CHECK (reference ~ '^[A-Za-z0-9][A-Za-z0-9 ./_:#-]{0,59}$'),
  note text NOT NULL DEFAULT ''
    CONSTRAINT repayment_note_length CHECK (char_length(note) <= 2000)
    CONSTRAINT repayment_note_text CHECK (note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  status text NOT NULL DEFAULT 'recorded' CHECK (status IN ('recorded', 'voided')),
  voided_at timestamptz,
  voided_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT repayment_voided CHECK (
    (status = 'voided') = (voided_at IS NOT NULL) AND (voided_at IS NULL) = (voided_by IS NULL)),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, voided_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX repayment_application ON grants.repayment (tenant_id, application_id, received_on);
CREATE INDEX repayment_received ON grants.repayment (tenant_id, received_on) WHERE status = 'recorded';
CREATE INDEX repayment_created_by ON grants.repayment (tenant_id, created_by);
CREATE INDEX repayment_voided_by ON grants.repayment (tenant_id, voided_by)
  WHERE voided_by IS NOT NULL;
SELECT app.enable_tenant_rls('grants.repayment');
SELECT app.deny_command('grants.repayment', 'DELETE');

CREATE FUNCTION grants.check_repayment_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.status <> 'recorded' THEN
    RAISE EXCEPTION 'A voided repayment does not change.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'repayment_voided_fixed';
  END IF;
  IF (NEW.tenant_id, NEW.id, NEW.application_id, NEW.amount_minor, NEW.received_on,
      NEW.reference, NEW.note, NEW.created_at, NEW.created_by)
       IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.application_id, OLD.amount_minor, OLD.received_on,
      OLD.reference, OLD.note, OLD.created_at, OLD.created_by) THEN
    RAISE EXCEPTION 'A repayment keeps what was recorded: void it and record it again.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'repayment_fixed';
  END IF;
  -- Voiding is the change of status; the database sets when.
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.voided_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_repayment_change BEFORE UPDATE ON grants.repayment
  FOR EACH ROW EXECUTE FUNCTION grants.check_repayment_change();
GRANT SELECT,
      INSERT (tenant_id, application_id, amount_minor, received_on, reference, note, created_by),
      UPDATE (status, voided_by)
   ON grants.repayment TO app_api;
