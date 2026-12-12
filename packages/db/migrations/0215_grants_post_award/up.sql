-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0215, up: what happens to an award after it is made (v0.5.0).
--
-- - grants.agreement: the terms the funder offers with an award, one for
--   each application. Staff write it as a draft and offer it; the grantee
--   accepts it in the portal. Once offered its terms stay as they are, and
--   once accepted nothing about it changes. Who accepted is the
--   application's own applicant, the only person the portal lets do it, so
--   no person is named here.
-- - grants.award_condition: what must happen before money moves. A
--   condition is about one instalment, or, with none, about every
--   instalment. An instalment is not sent to be paid while a condition on
--   it, or on the whole award, is still open. An instalment with a
--   condition cannot be removed until the condition is.
-- - grants.variation: a change to an agreed award, its amount and the
--   instalments not yet sent, asked for by one member and approved under the
--   organisation's own approval rules (ADR 0038). A released decision never
--   changes (migration 0013), so the award an applicant now holds is the
--   amount of the last variation applied, or the decision's where there is
--   none.
-- - grants.closeout: an award closed once its reports are accepted and no
--   payment is still on its way. What was never paid is released, and the
--   underspend the grantee reported is kept with it.
--
-- Every row is the tenant's own, under row-level security; tenant_id comes
-- from app.current_tenant_id() on insert.

CREATE TABLE grants.agreement (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  terms text NOT NULL
    CONSTRAINT agreement_terms_length CHECK (char_length(terms) BETWEEN 1 AND 20000)
    CONSTRAINT agreement_terms_text CHECK (terms !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'offered', 'accepted')),
  offered_at timestamptz,
  offered_by uuid,
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT agreement_once UNIQUE (tenant_id, application_id),
  CONSTRAINT agreement_offered CHECK (
    (state = 'draft') = (offered_at IS NULL) AND (offered_at IS NULL) = (offered_by IS NULL)),
  CONSTRAINT agreement_accepted CHECK ((state = 'accepted') = (accepted_at IS NOT NULL)),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, offered_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX agreement_created_by ON grants.agreement (tenant_id, created_by);
CREATE INDEX agreement_updated_by ON grants.agreement (tenant_id, updated_by);
CREATE INDEX agreement_offered_by ON grants.agreement (tenant_id, offered_by)
  WHERE offered_by IS NOT NULL;
SELECT app.enable_tenant_rls('grants.agreement');
SELECT app.deny_command('grants.agreement', 'DELETE');
CREATE TRIGGER set_updated_at BEFORE UPDATE ON grants.agreement
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE FUNCTION grants.check_agreement_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF (NEW.tenant_id, NEW.id, NEW.application_id, NEW.created_at, NEW.created_by)
       IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.application_id, OLD.created_at, OLD.created_by) THEN
    RAISE EXCEPTION 'An agreement keeps its application and who wrote it.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'agreement_fixed';
  END IF;
  IF OLD.state = 'accepted' THEN
    RAISE EXCEPTION 'An accepted agreement does not change.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'agreement_accepted_fixed';
  END IF;
  IF OLD.state = 'offered' AND NEW.terms IS DISTINCT FROM OLD.terms THEN
    RAISE EXCEPTION 'An offered agreement keeps its terms. Take the offer back first.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'agreement_offered_fixed';
  END IF;
  IF NEW.state = 'accepted' THEN
    IF OLD.state <> 'offered' THEN
      RAISE EXCEPTION 'Only an offered agreement is accepted.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'agreement_offered_first';
    END IF;
    NEW.accepted_at := pg_catalog.now();
  END IF;
  IF NEW.state = 'offered' AND OLD.state = 'draft' THEN
    NEW.offered_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_agreement_change BEFORE UPDATE ON grants.agreement
  FOR EACH ROW EXECUTE FUNCTION grants.check_agreement_change();
GRANT SELECT,
      INSERT (tenant_id, application_id, terms, created_by, updated_by),
      UPDATE (terms, state, offered_at, offered_by, accepted_at, updated_by)
   ON grants.agreement TO app_api;

CREATE TABLE grants.award_condition (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  title text NOT NULL
    CONSTRAINT award_condition_title_length CHECK (char_length(title) BETWEEN 1 AND 200)
    CONSTRAINT award_condition_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  payment_id uuid,
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'met', 'waived')),
  decided_at timestamptz,
  decided_by uuid,
  position integer NOT NULL CHECK (position >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT award_condition_position_once UNIQUE (tenant_id, application_id, position)
    DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT award_condition_decided CHECK (
    (state = 'open') = (decided_at IS NULL) AND (decided_at IS NULL) = (decided_by IS NULL)),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, payment_id) REFERENCES grants.payment (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, decided_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX award_condition_payment ON grants.award_condition (tenant_id, payment_id)
  WHERE payment_id IS NOT NULL;
CREATE INDEX award_condition_created_by ON grants.award_condition (tenant_id, created_by);
CREATE INDEX award_condition_decided_by ON grants.award_condition (tenant_id, decided_by)
  WHERE decided_by IS NOT NULL;
SELECT app.enable_tenant_rls('grants.award_condition');
GRANT SELECT, DELETE,
      INSERT (tenant_id, application_id, title, payment_id, position, created_by),
      UPDATE (title, payment_id, state, decided_at, decided_by, position)
   ON grants.award_condition TO app_api;

CREATE TABLE grants.variation (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  reason text NOT NULL
    CONSTRAINT variation_reason_length CHECK (char_length(reason) BETWEEN 1 AND 2000)
    CONSTRAINT variation_reason_text CHECK (reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  award_before_minor bigint NOT NULL CHECK (award_before_minor BETWEEN 1 AND 100000000000),
  award_after_minor bigint NOT NULL CHECK (award_after_minor BETWEEN 1 AND 100000000000),
  -- The schedule asked for, as the payments route takes one: checked by the
  -- API against the award when asked for and again when applied.
  payments jsonb NOT NULL
    CONSTRAINT variation_payments_shape CHECK (
      jsonb_typeof(payments) = 'array' AND jsonb_array_length(payments) <= 60),
  status text NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'applied', 'cancelled')),
  approval_request_id uuid NOT NULL,
  definition_key text NOT NULL DEFAULT 'grants.variation'
    CONSTRAINT variation_approval_key CHECK (definition_key = 'grants.variation'),
  step_id text NOT NULL DEFAULT 'approve_variation'
    CONSTRAINT variation_approval_step CHECK (step_id = 'approve_variation'),
  settled_at timestamptz,
  settled_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, approval_request_id),
  CONSTRAINT variation_settled CHECK (
    (status = 'requested') = (settled_at IS NULL) AND (settled_at IS NULL) = (settled_by IS NULL)),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, approval_request_id, definition_key, step_id)
    REFERENCES app.approval_request (tenant_id, id, definition_key, step_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, settled_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
-- One variation waits at a time for each award.
CREATE UNIQUE INDEX variation_one_waiting ON grants.variation (tenant_id, application_id)
  WHERE status = 'requested';
CREATE INDEX variation_application ON grants.variation (tenant_id, application_id, created_at);
CREATE INDEX variation_created_by ON grants.variation (tenant_id, created_by);
CREATE INDEX variation_settled_by ON grants.variation (tenant_id, settled_by)
  WHERE settled_by IS NOT NULL;
SELECT app.enable_tenant_rls('grants.variation');
SELECT app.deny_command('grants.variation', 'DELETE');

CREATE FUNCTION grants.check_variation_change()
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
      NEW.created_by)
       IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.application_id, OLD.reason, OLD.award_before_minor,
      OLD.award_after_minor, OLD.payments, OLD.approval_request_id, OLD.created_at,
      OLD.created_by) THEN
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
CREATE TRIGGER check_variation_change BEFORE UPDATE ON grants.variation
  FOR EACH ROW EXECUTE FUNCTION grants.check_variation_change();
GRANT SELECT,
      INSERT (tenant_id, application_id, reason, award_before_minor, award_after_minor, payments,
              approval_request_id, created_by),
      UPDATE (status, settled_at, settled_by)
   ON grants.variation TO app_api;

CREATE TABLE grants.closeout (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  award_minor bigint NOT NULL CHECK (award_minor BETWEEN 1 AND 100000000000),
  paid_minor bigint NOT NULL CHECK (paid_minor BETWEEN 0 AND 100000000000),
  released_minor bigint NOT NULL CHECK (released_minor BETWEEN 0 AND 100000000000),
  underspend_minor bigint NOT NULL CHECK (underspend_minor BETWEEN 0 AND 100000000000),
  note text NOT NULL DEFAULT ''
    CONSTRAINT closeout_note_length CHECK (char_length(note) <= 2000)
    CONSTRAINT closeout_note_text CHECK (note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  closed_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT closeout_once UNIQUE (tenant_id, application_id),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, closed_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX closeout_closed_by ON grants.closeout (tenant_id, closed_by);
SELECT app.enable_tenant_rls('grants.closeout');
SELECT app.deny_command('grants.closeout', 'UPDATE');
SELECT app.deny_command('grants.closeout', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, application_id, award_minor, paid_minor, released_minor,
              underspend_minor, note, closed_by)
   ON grants.closeout TO app_api;
