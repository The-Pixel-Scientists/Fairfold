-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0601, up: what each offer of a grant agreement said (#1075).
--
-- An agreement is one row, so taking an offer back and writing new terms lost
-- the ones people were offered, and may have signed: a signature keeps only a
-- hash. grants.agreement_offer keeps the terms of each offer, and how many
-- people had to sign it, from the moment it is made. A trigger writes it, so
-- no caller can offer an agreement without one, and nothing changes it. Who
-- signed each is in grants.agreement_signature, by the number of the offer.
--
-- The offers that stand now, and the ones accepted, are written here. A draft
-- whose offer was taken back before this may have been changed since, so what
-- it was offered with cannot be known.
--
-- Every row is the tenant's own, under row-level security.

CREATE TABLE grants.agreement_offer (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id uuid NOT NULL,
  -- Which offer of the agreement it was, from 1. An agreement accepted before
  -- offers were counted (0540) is 0.
  offer integer NOT NULL
    CONSTRAINT agreement_offer_number CHECK (offer >= 0),
  terms text NOT NULL
    CONSTRAINT agreement_offer_terms_length CHECK (char_length(terms) BETWEEN 1 AND 20000)
    CONSTRAINT agreement_offer_terms_text CHECK (terms !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  signatures_needed smallint NOT NULL
    CONSTRAINT agreement_offer_signatures CHECK (signatures_needed BETWEEN 1 AND 10),
  offered_at timestamptz NOT NULL,
  offered_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT agreement_offer_once UNIQUE (tenant_id, agreement_id, offer),
  FOREIGN KEY (tenant_id, agreement_id) REFERENCES grants.agreement (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, offered_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX agreement_offer_offered_by ON grants.agreement_offer (tenant_id, offered_by);

ALTER TABLE grants.agreement NO FORCE ROW LEVEL SECURITY;
INSERT INTO grants.agreement_offer
  (tenant_id, agreement_id, offer, terms, signatures_needed, offered_at, offered_by)
SELECT tenant_id, id, offer, terms, signatures_needed, offered_at, offered_by
  FROM grants.agreement
 WHERE state <> 'draft';
ALTER TABLE grants.agreement FORCE ROW LEVEL SECURITY;

SELECT app.enable_tenant_rls('grants.agreement_offer');
SELECT app.deny_command('grants.agreement_offer', 'UPDATE');
SELECT app.deny_command('grants.agreement_offer', 'DELETE');

CREATE FUNCTION grants.keep_agreement_offer()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  INSERT INTO grants.agreement_offer
    (tenant_id, agreement_id, offer, terms, signatures_needed, offered_at, offered_by)
  VALUES (NEW.tenant_id, NEW.id, NEW.offer, NEW.terms, NEW.signatures_needed, NEW.offered_at,
          NEW.offered_by);
  RETURN NULL;
END
$function$;
CREATE TRIGGER keep_agreement_offer AFTER UPDATE OF state ON grants.agreement
  FOR EACH ROW WHEN (OLD.state = 'draft' AND NEW.state = 'offered')
  EXECUTE FUNCTION grants.keep_agreement_offer();

GRANT SELECT,
      INSERT (tenant_id, agreement_id, offer, terms, signatures_needed, offered_at, offered_by)
   ON grants.agreement_offer TO app_api;
-- A subject access request lists the agreements of a grant made to one person.
GRANT SELECT ON grants.agreement_offer TO app_worker;
