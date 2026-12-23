-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0441, up: changes an agent proposes and a person decides (ADR
-- 0082, issue #376).
--
-- A proposal holds what an agent asked to change on one record, how that
-- part of the record stood at the time, and what it would become. It
-- changes nothing. A signed-in member settles it once: made, declined or,
-- by the member the agent acts for, withdrawn. The change itself is made by
-- the record's own route, in the same transaction and with the deciding
-- member's permission, and that tool's own tables and rules hold as ever.
--
-- The database names who settles a proposal, from the transaction's own
-- member, and refuses to settle one twice, to make one that has run out or,
-- where the tenant asks for a second person, to let the member whose agent
-- proposed it be the one who makes it.
--
-- subject_party_id is the person or organisation the record is, where it is
-- one. Erasing them empties the proposal, and nothing about them is kept
-- again.

ALTER TABLE connect.agent_settings
  ADD COLUMN proposal_days smallint NOT NULL DEFAULT 14
    CHECK (proposal_days BETWEEN 1 AND 90),
  ADD COLUMN second_person boolean NOT NULL DEFAULT false,
  ADD COLUMN keep_proposals_days integer NOT NULL DEFAULT 365
    CHECK (keep_proposals_days BETWEEN 30 AND 2555);
GRANT INSERT (proposal_days, second_person, keep_proposals_days),
      UPDATE (proposal_days, second_person, keep_proposals_days)
   ON connect.agent_settings TO app_api;

CREATE TABLE connect.agent_proposal (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  tool text NOT NULL CHECK (tool ~ '^[a-z][a-z0-9_]{2,99}$'),
  record_id uuid NOT NULL,
  subject_party_id uuid,
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 300),
  path text CHECK (path ~ '^(/[A-Za-z0-9_-]{1,100}){1,6}$'),
  params jsonb NOT NULL CHECK (jsonb_typeof(params) = 'object'),
  change jsonb NOT NULL CHECK (jsonb_typeof(change) = 'object'
    AND octet_length(change::text) <= 100000),
  was jsonb NOT NULL CHECK (jsonb_typeof(was) = 'object' AND octet_length(was::text) <= 100000),
  becomes jsonb NOT NULL CHECK (jsonb_typeof(becomes) = 'object'
    AND octet_length(becomes::text) <= 100000),
  agent_reason text NOT NULL CHECK (char_length(agent_reason) BETWEEN 1 AND 1000),
  state text NOT NULL DEFAULT 'waiting'
    CHECK (state IN ('waiting', 'made', 'declined', 'withdrawn', 'expired')),
  note text CHECK (char_length(note) BETWEEN 1 AND 1000),
  settled_by uuid,
  settled_at timestamptz,
  -- The trigger sets it from the tenant's own number of days, whatever is sent.
  expires_at timestamptz NOT NULL DEFAULT 'infinity',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agent_proposal_settled_whole CHECK ((state = 'waiting') = (settled_at IS NULL)),
  CONSTRAINT agent_proposal_decided_by CHECK (
    state NOT IN ('made', 'declined') OR settled_by IS NOT NULL),
  CONSTRAINT agent_proposal_expiry CHECK (expires_at > created_at),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, connection_id) REFERENCES connect.agent_connection (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, settled_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, subject_party_id) REFERENCES party.party (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX agent_proposal_waiting ON connect.agent_proposal (tenant_id, created_at, id)
  WHERE state = 'waiting';
CREATE INDEX agent_proposal_newest ON connect.agent_proposal (tenant_id, created_at DESC, id);
CREATE INDEX agent_proposal_member
  ON connect.agent_proposal (tenant_id, membership_id, created_at DESC);
CREATE INDEX agent_proposal_record ON connect.agent_proposal (tenant_id, record_id);
CREATE INDEX agent_proposal_connection ON connect.agent_proposal (tenant_id, connection_id);
CREATE INDEX agent_proposal_subject ON connect.agent_proposal (tenant_id, subject_party_id);
SELECT app.enable_tenant_rls('connect.agent_proposal');

CREATE FUNCTION connect.check_agent_proposal()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  days smallint;
  second boolean;
  erased CONSTANT boolean := NEW.subject_party_id IS NOT NULL
    AND party.is_erased(NEW.tenant_id, NEW.subject_party_id);
BEGIN
  SELECT s.proposal_days, s.second_person INTO days, second
    FROM connect.agent_settings s WHERE s.tenant_id = NEW.tenant_id;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (
      SELECT 1 FROM connect.agent_connection c
       WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.connection_id
         AND c.membership_id = NEW.membership_id
         AND c.revoked_at IS NULL AND c.expires_at > pg_catalog.now()
    ) THEN
      RAISE EXCEPTION 'A change is proposed only through a live connection, for its own member.'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.created_at := pg_catalog.now();
    NEW.expires_at := pg_catalog.now() + pg_catalog.make_interval(days => COALESCE(days, 14));
    NEW.state := 'waiting';
    NEW.settled_by := NULL;
    NEW.settled_at := NULL;
    RETURN NEW;
  END IF;

  IF erased AND (NEW.change <> '{}' OR NEW.was <> '{}' OR NEW.becomes <> '{}'
                 OR NEW.label <> 'erased' OR NEW.agent_reason <> 'erased' OR NEW.note <> 'erased') THEN
    RAISE EXCEPTION 'An erased party''s data never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  -- What was proposed is what the person sees: it is never reworded, only emptied by an erasure.
  IF NOT erased AND (NEW.change, NEW.was, NEW.becomes, NEW.label, NEW.agent_reason)
     IS DISTINCT FROM (OLD.change, OLD.was, OLD.becomes, OLD.label, OLD.agent_reason) THEN
    RAISE EXCEPTION 'A proposed change stays as it was proposed.'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.state = OLD.state THEN
    IF NOT erased AND NEW.note IS DISTINCT FROM OLD.note THEN
      RAISE EXCEPTION 'A note is written as a proposed change is settled, and stays.'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.settled_by := OLD.settled_by;
    NEW.settled_at := OLD.settled_at;
    RETURN NEW;
  END IF;
  IF OLD.state <> 'waiting' THEN
    RAISE EXCEPTION 'A proposed change that has been settled stays as it is.'
      USING ERRCODE = 'check_violation';
  END IF;
  NEW.settled_at := pg_catalog.now();
  NEW.settled_by := NULLIF(pg_catalog.current_setting('app.membership_id', true), '')::uuid;
  IF NEW.state = 'expired' THEN
    IF OLD.expires_at > pg_catalog.now() THEN
      RAISE EXCEPTION 'A proposed change runs out only at its own time.'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.settled_by := NULL;
  ELSIF NEW.state IN ('made', 'declined') THEN
    IF NEW.settled_by IS NULL THEN
      RAISE EXCEPTION 'A person decides a proposed change.' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.state = 'made' AND OLD.expires_at <= pg_catalog.now() THEN
      RAISE EXCEPTION 'A proposed change that has run out is never made.'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.state = 'made' AND second IS TRUE AND NEW.settled_by = OLD.membership_id THEN
      RAISE EXCEPTION 'Someone other than the member whose agent proposed a change makes it.'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NOT erased AND NEW.settled_by IS DISTINCT FROM OLD.membership_id THEN
    RAISE EXCEPTION 'Only the member whose agent proposed a change withdraws it.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_agent_proposal BEFORE INSERT OR UPDATE ON connect.agent_proposal
  FOR EACH ROW EXECUTE FUNCTION connect.check_agent_proposal();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF subject_party_id
  ON connect.agent_proposal
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('subject_party_id');

GRANT SELECT,
      INSERT (tenant_id, connection_id, membership_id, tool, record_id, subject_party_id, label,
              path, params, change, was, becomes, agent_reason),
      UPDATE (state, note, subject_party_id)
   ON connect.agent_proposal TO app_api;

-- app_worker reads for subject access, empties a proposal on erasure, marks
-- the ones that have run out and deletes them once the tenant's own time to
-- keep them has passed.
GRANT SELECT (tenant_id, id, keep_proposals_days, proposal_days, second_person)
   ON connect.agent_settings TO app_worker;
GRANT SELECT, DELETE, UPDATE (state, label, path, change, was, becomes, agent_reason, note)
   ON connect.agent_proposal TO app_worker;

-- The warehouse gets what the data contract sends: never the record, the
-- words or who decided.
GRANT USAGE ON SCHEMA connect TO app_warehouse;
GRANT SELECT (tenant_id, id, tool, state, created_at, expires_at, settled_at)
   ON connect.agent_proposal TO app_warehouse;
