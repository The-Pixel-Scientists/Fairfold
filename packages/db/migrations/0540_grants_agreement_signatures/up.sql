-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0540, up: grant agreements signed by more than one person
-- (ADR 0121).
--
-- One person at the grantee's organisation accepted an agreement. A funder
-- may now ask for up to ten, and the agreement is accepted, which is what
-- lets a payment go, only once that many have signed.
--
-- - grants.agreement gains how many must sign, set while it is a draft, and
--   how many times it has been offered. Taking an offer back ends the
--   signatures given to it, since its terms may change. It also keeps what
--   it said when it was accepted, because a condition can be changed later.
-- - grants.agreement_signature: who signed, their role there as they gave it,
--   and when. Their name is kept as it was that day, since they can change
--   it later. Each keeps a hash of what it was given to: the terms, the
--   award, its dates, its payments and what each depends on, and its
--   conditions and the payment each holds back. A signature counts
--   only while the agreement still reads the same, so nobody is held to
--   something they did not see. The database makes the hash and does the
--   counting; no caller can.
-- - A signature is given by somebody who may speak for the organisation on
--   the application: its applicant, or a colleague they let submit. It never
--   changes. Erasing the person clears their name and role (ADR 0027).
-- - grants.agreement_setting: how many people sign a new agreement. One row
--   for each tenant that has changed what ships, which is one.
--
-- An agreement that needs one signature may still be accepted without one,
-- as every agreement accepted before this was, so that the version of the
-- API before this one goes on working while this one is brought in.
--
-- Every row is the tenant's own, under row-level security; tenant_id comes
-- from app.current_tenant_id() on insert.

ALTER TABLE grants.agreement
  ADD COLUMN signatures_needed smallint NOT NULL DEFAULT 1
    CONSTRAINT agreement_signatures_needed_range CHECK (signatures_needed BETWEEN 1 AND 10),
  ADD COLUMN offer integer NOT NULL DEFAULT 0
    CONSTRAINT agreement_offer CHECK (offer >= 0),
  -- What it said when it was accepted (grants.agreement_says); the trigger sets
  -- it. Null for one accepted before this.
  ADD COLUMN agreed jsonb;

CREATE TABLE grants.agreement_setting (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  signatures_needed smallint NOT NULL
    CONSTRAINT agreement_setting_signatures CHECK (signatures_needed BETWEEN 1 AND 10),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT agreement_setting_once UNIQUE (tenant_id),
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX agreement_setting_updated_by ON grants.agreement_setting (tenant_id, updated_by);
SELECT app.enable_tenant_rls('grants.agreement_setting');
SELECT app.deny_command('grants.agreement_setting', 'DELETE');
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON grants.agreement_setting
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, INSERT (tenant_id, signatures_needed, updated_by),
      UPDATE (signatures_needed, updated_by)
   ON grants.agreement_setting TO app_api;

CREATE TABLE grants.agreement_signature (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id uuid NOT NULL,
  -- Which offer it was given to; the trigger sets it.
  offer integer NOT NULL,
  person_id uuid NOT NULL,
  -- Their name on the day, from their record; the trigger sets it. Empty where they had none.
  signer_name text NOT NULL DEFAULT '',
  -- Their role at the organisation, as they gave it. Empty where one signature was enough.
  role text NOT NULL DEFAULT ''
    CONSTRAINT agreement_signature_role_length CHECK (char_length(role) <= 100)
    CONSTRAINT agreement_signature_role_text CHECK (role !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- What it was given to (grants.agreement_digest); the trigger sets it.
  agreed_sha256 bytea NOT NULL
    CONSTRAINT agreement_signature_sha256_size CHECK (octet_length(agreed_sha256) = 32),
  signed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  -- Once for each thing they saw: they sign again if it changes.
  CONSTRAINT agreement_signature_once
    UNIQUE (tenant_id, agreement_id, offer, person_id, agreed_sha256),
  FOREIGN KEY (tenant_id, agreement_id) REFERENCES grants.agreement (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX agreement_signature_person ON grants.agreement_signature (tenant_id, person_id);
SELECT app.enable_tenant_rls('grants.agreement_signature');
SELECT app.deny_command('grants.agreement_signature', 'DELETE');

-- What somebody who signs an agreement now is agreeing to: its terms, and the
-- award, dates, payments and conditions shown with it. A payment says what it
-- depends on, and a condition the payment it holds back and the report that
-- meets it, since each decides when money moves. Whether a condition is
-- met, or a payment made, is left out: neither changes what was agreed. Read
-- as the caller, so row-level security keeps it to the tenant. Null where
-- there is no such agreement.
CREATE FUNCTION grants.agreement_says(agreement uuid)
  RETURNS jsonb
  LANGUAGE sql
  STABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT jsonb_build_object(
    'terms', g.terms,
    'award', coalesce(
      (SELECT v.award_after_minor FROM grants.variation v
        WHERE v.tenant_id = g.tenant_id AND v.application_id = g.application_id
          AND v.status = 'applied'
        ORDER BY v.settled_at DESC, v.id DESC LIMIT 1),
      (SELECT d.amount_minor FROM grants.decision d
        WHERE d.tenant_id = g.tenant_id AND d.application_id = g.application_id)),
    'currency', (SELECT d.currency FROM grants.decision d
                  WHERE d.tenant_id = g.tenant_id AND d.application_id = g.application_id),
    'dates', coalesce(
      (SELECT jsonb_build_array(f.starts_on, f.ends_on) FROM grants.fellowship f
        WHERE f.tenant_id = g.tenant_id AND f.application_id = g.application_id),
      (SELECT jsonb_build_array(t.starts_on, t.ends_on) FROM grants.grant_dates t
        WHERE t.tenant_id = g.tenant_id AND t.application_id = g.application_id),
      jsonb_build_array(NULL, NULL)),
    'payments', (SELECT jsonb_agg(jsonb_build_object(
                          'dueOn', p.due_on, 'amountMinor', p.amount_minor,
                          'basis', p.basis, 'condition', p.condition) ORDER BY p.position)
                   FROM grants.payment p
                  WHERE p.tenant_id = g.tenant_id AND p.application_id = g.application_id),
    'conditions', (SELECT jsonb_agg(jsonb_build_object(
                            'title', c.title,
                            'payment', CASE WHEN h.id IS NOT NULL THEN jsonb_build_object(
                              'number', h.position, 'dueOn', h.due_on,
                              'amountMinor', h.amount_minor) END,
                            'report', r.title)
                          ORDER BY c.title COLLATE "C", h.position, r.title COLLATE "C")
                     FROM grants.award_condition c
                     LEFT JOIN grants.payment h
                       ON h.tenant_id = c.tenant_id AND h.id = c.payment_id
                     LEFT JOIN grants.progress_report r
                       ON r.tenant_id = c.tenant_id AND r.id = c.report_id
                    WHERE c.tenant_id = g.tenant_id AND c.application_id = g.application_id)
  )
    FROM grants.agreement g
   WHERE g.tenant_id = app.current_tenant_id() AND g.id = agreement
$function$;
REVOKE ALL ON FUNCTION grants.agreement_says(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION grants.agreement_says(uuid) TO app_api;

-- The same as a SHA-256, which a signature keeps.
CREATE FUNCTION grants.agreement_digest(agreement uuid)
  RETURNS bytea
  LANGUAGE sql
  STABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT sha256(convert_to(grants.agreement_says(agreement)::text, 'UTF8'))
$function$;
REVOKE ALL ON FUNCTION grants.agreement_digest(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION grants.agreement_digest(uuid) TO app_api;

-- A signature is given to the agreement as it is offered now, by somebody who
-- may speak for the organisation, and never changes: a party merge moves its
-- person on its own (ADR 0025), and the worker only takes an erased person's
-- name and role away (ADR 0027).
CREATE FUNCTION grants.check_agreement_signature()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  offered grants.agreement;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF current_user = 'app_worker' THEN
      IF pg_catalog.to_jsonb(NEW) IS NOT DISTINCT FROM pg_catalog.to_jsonb(OLD) THEN
        RETURN NEW;
      END IF;
      IF NEW.role <> '' OR NEW.signer_name <> ''
         OR pg_catalog.to_jsonb(NEW) - 'role' - 'signer_name'
           IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - 'role' - 'signer_name'
         OR NOT party.is_erased(OLD.tenant_id, OLD.person_id) THEN
        RAISE EXCEPTION 'The worker only clears the name and role of an erased person.'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
      RETURN NEW;
    END IF;
    IF pg_catalog.to_jsonb(NEW) - 'person_id'
         IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - 'person_id' THEN
      RAISE EXCEPTION 'A signature never changes.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'agreement_signature_fixed';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() THEN
    RAISE EXCEPTION 'An agreement is signed only in its own tenant.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO offered FROM grants.agreement g
   WHERE g.tenant_id = NEW.tenant_id AND g.id = NEW.agreement_id
   FOR UPDATE;
  IF offered.state IS DISTINCT FROM 'offered' THEN
    RAISE EXCEPTION 'Only an offered agreement is signed.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'agreement_signature_offered';
  END IF;
  IF NOT EXISTS (
      SELECT FROM grants.application a
       WHERE a.tenant_id = NEW.tenant_id AND a.id = offered.application_id
         AND a.applicant_person_id = NEW.person_id)
     AND NOT EXISTS (
      SELECT FROM grants.application_colleague c
       WHERE c.tenant_id = NEW.tenant_id AND c.application_id = offered.application_id
         AND c.person_id = NEW.person_id AND c.may_submit AND c.ending IS NULL) THEN
    RAISE EXCEPTION 'An agreement is signed by somebody who may speak for the organisation.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'agreement_signature_standing';
  END IF;
  SELECT pg_catalog.concat_ws(' ', nullif(p.given_name, ''), nullif(p.family_name, ''))
    INTO STRICT NEW.signer_name
    FROM party.person p
   WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.person_id;
  NEW.offer := offered.offer;
  NEW.agreed_sha256 := grants.agreement_digest(NEW.agreement_id);
  NEW.signed_at := pg_catalog.now();
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_agreement_signature BEFORE INSERT OR UPDATE ON grants.agreement_signature
  FOR EACH ROW EXECUTE FUNCTION grants.check_agreement_signature();
-- An erased person signs nothing (ADR 0027).
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id
  ON grants.agreement_signature
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
GRANT SELECT,
      INSERT (tenant_id, agreement_id, person_id, role),
      UPDATE (person_id)
   ON grants.agreement_signature TO app_api;
-- A subject access request lists what a person signed, and erasing them clears their name and role.
GRANT SELECT, UPDATE (role, signer_name) ON grants.agreement_signature TO app_worker;

-- As migration 0215, and: how many must sign is set while it is a draft, each
-- offer is counted, and it is accepted only once that many people have signed
-- what it says now, which is then kept.
CREATE OR REPLACE FUNCTION grants.check_agreement_change()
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
  IF OLD.state <> 'draft' AND NEW.signatures_needed IS DISTINCT FROM OLD.signatures_needed THEN
    RAISE EXCEPTION 'An offered agreement keeps how many people sign it. Take the offer back first.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'agreement_offered_fixed';
  END IF;
  NEW.offer := OLD.offer;
  NEW.agreed := OLD.agreed;
  IF NEW.state = 'accepted' THEN
    IF OLD.state <> 'offered' THEN
      RAISE EXCEPTION 'Only an offered agreement is accepted.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'agreement_offered_first';
    END IF;
    IF OLD.signatures_needed > 1 AND (
         SELECT count(DISTINCT s.person_id) FROM grants.agreement_signature s
          WHERE s.tenant_id = OLD.tenant_id AND s.agreement_id = OLD.id AND s.offer = OLD.offer
            AND s.agreed_sha256 = grants.agreement_digest(OLD.id)) < OLD.signatures_needed THEN
      RAISE EXCEPTION 'The agreement does not have the signatures it needs.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'agreement_signatures_needed';
    END IF;
    NEW.accepted_at := pg_catalog.now();
    NEW.agreed := grants.agreement_says(OLD.id);
  END IF;
  IF NEW.state = 'offered' AND OLD.state = 'draft' THEN
    NEW.offered_at := pg_catalog.now();
    NEW.offer := OLD.offer + 1;
  END IF;
  RETURN NEW;
END
$function$;

GRANT INSERT (signatures_needed), UPDATE (signatures_needed) ON grants.agreement TO app_api;
