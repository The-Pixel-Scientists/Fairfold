-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0173, up: the engage schema (ADR 0016, ADR 0033): mailings and
-- their deliveries. Lists and caps copy the contracts in
-- modules/engage/src/contracts; test/engage/contracts.test.ts reads them
-- back.
--
-- A mailing is a message staff write once and send to the people in an
-- audience who agreed to hear about its purpose. Its name, subject and
-- message are staff's words to many people, which must not be about one
-- person. A list or segment is named by its id alone, with no foreign key:
-- crm does not publish that key (ADR 0016), so the server reads it through
-- crm's server. The purpose is a key from party's list of consent purposes,
-- which the server checks; the column takes any key, so a purpose a funder
-- names later needs no change here.
--
-- A delivery is the mailing's outbox row for one person (ADR 0033): who,
-- what became of it and a code. It holds no address and no words: the
-- sender reads the address from party at the moment of sending.
--
-- Every table is a tenant table under app.enable_tenant_rls(), with column
-- grants. Times come from the database. Text is as line() and paragraphs()
-- leave it, with the same patterns as migration 0009. The migration writes
-- no audit event, and no trigger does: the server writes them with the
-- actor from the session (rules 4 and 6).

CREATE SCHEMA engage AUTHORIZATION migrator;
REVOKE ALL ON SCHEMA engage FROM PUBLIC;
GRANT USAGE ON SCHEMA engage TO app_api, app_worker;

CREATE TABLE engage.mailing (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200)
    CONSTRAINT mailing_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  subject text NOT NULL DEFAULT '' CHECK (char_length(subject) BETWEEN 0 AND 200)
    CONSTRAINT mailing_subject_text CHECK (subject !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) BETWEEN 0 AND 20000)
    CONSTRAINT mailing_body_text CHECK (body !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  audience_kind text CHECK (audience_kind IN ('everyone', 'list', 'segment')),
  audience_id uuid,
  purpose text CHECK (purpose ~ '^[a-z][a-z0-9_]{0,62}$'),
  state text NOT NULL DEFAULT 'draft'
    CHECK (state IN ('draft', 'queued', 'sending', 'sent', 'cancelled')),
  queued_at timestamptz,
  queued_by uuid,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  -- A list or a segment is named; everyone who agreed needs no id.
  CONSTRAINT mailing_audience CHECK (
    (audience_kind IS NOT NULL AND audience_kind IN ('list', 'segment'))
    = (audience_id IS NOT NULL)),
  -- Nothing leaves a draft without a subject, a message, an audience, a
  -- purpose and the member who sent it.
  CONSTRAINT mailing_complete CHECK (
    state = 'draft'
    OR (subject <> '' AND body <> '' AND audience_kind IS NOT NULL AND purpose IS NOT NULL)),
  CONSTRAINT mailing_queued CHECK (
    (state = 'draft') = (queued_at IS NULL) AND (queued_at IS NULL) = (queued_by IS NULL)),
  CONSTRAINT mailing_completed CHECK (
    (state IN ('sent', 'cancelled')) = (completed_at IS NOT NULL)),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, queued_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX mailing_newest ON engage.mailing (tenant_id, created_at DESC, id);

-- A mailing moves one way: draft, queued, sending, sent, or cancelled
-- before it has finished. Once it has left draft its words, audience and
-- purpose never change, so what went out stays on record. queued_at and
-- completed_at take the database's time.
CREATE FUNCTION engage.check_mailing_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.state <> 'draft' AND (
       (NEW.name, NEW.subject, NEW.body, NEW.audience_kind, NEW.audience_id, NEW.purpose,
        NEW.queued_by)
       IS DISTINCT FROM
       (OLD.name, OLD.subject, OLD.body, OLD.audience_kind, OLD.audience_id, OLD.purpose,
        OLD.queued_by)) THEN
    RAISE EXCEPTION 'A mailing that has left draft never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.state IS DISTINCT FROM OLD.state THEN
    IF NOT ((OLD.state = 'draft' AND NEW.state = 'queued')
            OR (OLD.state = 'queued' AND NEW.state IN ('sending', 'sent', 'cancelled'))
            OR (OLD.state = 'sending' AND NEW.state IN ('sent', 'cancelled'))) THEN
      RAISE EXCEPTION 'A mailing cannot move from % to %.', OLD.state, NEW.state
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF NEW.state = 'queued' THEN
      NEW.queued_at := pg_catalog.now();
    END IF;
    IF NEW.state IN ('sent', 'cancelled') THEN
      NEW.completed_at := pg_catalog.now();
    END IF;
  ELSE
    NEW.queued_at := OLD.queued_at;
    NEW.completed_at := OLD.completed_at;
  END IF;
  RETURN NEW;
END
$function$;

-- Only a draft is removed.
CREATE FUNCTION engage.keep_sent_mailing()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.state <> 'draft' THEN
    RAISE EXCEPTION 'A mailing that has left draft is never removed.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN OLD;
END
$function$;

SELECT app.enable_tenant_rls('engage.mailing');
CREATE TRIGGER set_created_at BEFORE INSERT ON engage.mailing
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON engage.mailing
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER check_mailing_change BEFORE UPDATE ON engage.mailing
  FOR EACH ROW EXECUTE FUNCTION engage.check_mailing_change();
CREATE TRIGGER keep_sent_mailing BEFORE DELETE ON engage.mailing
  FOR EACH ROW EXECUTE FUNCTION engage.keep_sent_mailing();
-- A new mailing is always a draft: state, queued_at and completed_at are
-- not in the insert grant.
GRANT SELECT, DELETE,
      INSERT (tenant_id, name, subject, body, audience_kind, audience_id, purpose,
              created_by, updated_by),
      UPDATE (name, subject, body, audience_kind, audience_id, purpose, state, queued_by,
              updated_by)
   ON engage.mailing TO app_api;
-- The worker reads what to send and moves the mailing on, and nothing else.
GRANT SELECT, UPDATE (state) ON engage.mailing TO app_worker;

-- One row for each person a mailing goes to, added when the mailing is
-- queued and never removed. The worker asks party about the person at the
-- moment of sending and records the answer: sent, skipped with party's
-- skip code, or failed with the sender's failure code. A mailing cancelled
-- first leaves its waiting rows skipped with `cancelled`.
CREATE TABLE engage.delivery (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mailing_id uuid NOT NULL,
  person_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'sent', 'skipped', 'failed')),
  code text CHECK (code ~ '^[a-z][a-z_]{0,39}$'),
  attempted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, mailing_id, person_id),
  CONSTRAINT delivery_code CHECK ((state IN ('skipped', 'failed')) = (code IS NOT NULL)),
  CONSTRAINT delivery_attempted CHECK ((state = 'pending') = (attempted_at IS NULL)),
  FOREIGN KEY (tenant_id, mailing_id) REFERENCES engage.mailing (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX delivery_by_state ON engage.delivery (tenant_id, mailing_id, state, id);
CREATE INDEX delivery_person ON engage.delivery (tenant_id, person_id);

-- An outcome is recorded once: only a waiting row changes, and it takes the
-- database's time. A merge may move a row to the surviving person.
CREATE FUNCTION engage.check_delivery_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.mailing_id IS DISTINCT FROM OLD.mailing_id THEN
    RAISE EXCEPTION 'A delivery stays with its mailing.' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.state, NEW.code) IS DISTINCT FROM (OLD.state, OLD.code) THEN
    IF OLD.state <> 'pending' THEN
      RAISE EXCEPTION 'A delivery''s outcome is recorded once.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    NEW.attempted_at := pg_catalog.now();
  ELSE
    NEW.attempted_at := OLD.attempted_at;
  END IF;
  RETURN NEW;
END
$function$;

-- Deliveries are added only to a mailing that has just been queued, never
-- to a draft or to one that is sending or finished. A mailing this tenant
-- does not have is left to the foreign key and the row's policy.
CREATE FUNCTION engage.check_delivery_mailing()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  mailing_state text;
BEGIN
  SELECT m.state INTO mailing_state
    FROM engage.mailing m
   WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.mailing_id
     FOR SHARE;
  IF mailing_state <> 'queued' THEN
    RAISE EXCEPTION 'Deliveries are added only when a mailing is queued.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;

SELECT app.enable_tenant_rls('engage.delivery');
SELECT app.deny_command('engage.delivery', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON engage.delivery
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON engage.delivery
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER check_delivery_mailing BEFORE INSERT ON engage.delivery
  FOR EACH ROW EXECUTE FUNCTION engage.check_delivery_mailing();
CREATE TRIGGER check_delivery_change BEFORE UPDATE ON engage.delivery
  FOR EACH ROW EXECUTE FUNCTION engage.check_delivery_change();
-- Nothing new is written about an erased person (ADR 0027, "erased is
-- final"): no delivery is added for one, and none is moved to one.
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id ON engage.delivery
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
-- The API adds the waiting rows when a member queues the mailing, skips
-- them when one cancels it, and moves a merged person's rows.
GRANT SELECT, INSERT (tenant_id, mailing_id, person_id), UPDATE (state, code, person_id)
   ON engage.delivery TO app_api;
GRANT SELECT, UPDATE (state, code) ON engage.delivery TO app_worker;
