-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0416, up: community votes (#119, ADR 0068). A round's shortlist
-- goes to a vote; each voter on its register has one key and one ballot;
-- the ballot says nothing about who cast it; staff count, confirm and then
-- publish. A vote never makes, records or releases a decision (rule 9).
--
-- Marks and ballots are written only by grants.cast_vote(), and hidden from
-- app_api until voting has closed. The three public functions resolve the
-- tenant from the slug and set none (ADR 0019).

DO $roles$
DECLARE
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['owner_grants_public_vote', 'owner_grants_join_vote',
                                   'owner_grants_cast_vote'] LOOP
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = role_name) THEN
      RAISE EXCEPTION 'Role % does not exist. Run roles script version 11 or later before migration 0416.', role_name;
    END IF;
  END LOOP;
END
$roles$;

CREATE TABLE grants.vote (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  introduction text NOT NULL DEFAULT '' CHECK (char_length(introduction) <= 4000),
  -- What a person says is true of them when they sign up, such as where they live.
  eligibility text NOT NULL DEFAULT '' CHECK (char_length(eligibility) <= 1000),
  kind text NOT NULL CHECK (kind IN ('one', 'several', 'ranked', 'budget')),
  max_choices integer CHECK (max_choices BETWEEN 1 AND 100),
  budget_minor bigint CHECK (budget_minor BETWEEN 1 AND 9007199254740991),
  opens_at timestamptz NOT NULL,
  closes_at timestamptz NOT NULL,
  timezone text NOT NULL,
  sign_up boolean NOT NULL DEFAULT false,
  -- Outward codes, or the start of one: 'EX4', 'EX'. Empty asks for no postcode.
  postcode_areas text[] NOT NULL DEFAULT '{}' CHECK (cardinality(postcode_areas) <= 200),
  keep_voters_days integer NOT NULL DEFAULT 180 CHECK (keep_voters_days BETWEEN 1 AND 365),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'set', 'counted', 'confirmed', 'published', 'cancelled')),
  outcome_note text NOT NULL DEFAULT '' CHECK (char_length(outcome_note) <= 2000),
  reminded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT vote_window CHECK (closes_at > opens_at),
  CONSTRAINT vote_choices CHECK ((kind IN ('several', 'ranked')) = (max_choices IS NOT NULL)),
  CONSTRAINT vote_budget CHECK ((kind = 'budget') = (budget_minor IS NOT NULL)),
  FOREIGN KEY (tenant_id, round_id) REFERENCES grants.round (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX vote_round ON grants.vote (tenant_id, round_id);
CREATE INDEX vote_created_by ON grants.vote (tenant_id, created_by);
CREATE INDEX vote_updated_by ON grants.vote (tenant_id, updated_by);
SELECT app.enable_tenant_rls('grants.vote');
SELECT app.deny_command('grants.vote', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.vote
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON grants.vote
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- What may change, and when. Once voting opens, what voters see is fixed;
-- the closing time may only move later, or to now; and once it has passed it
-- never moves, so nobody can close, look and open again.
CREATE FUNCTION grants.keep_vote()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  at CONSTANT timestamptz := pg_catalog.now();
BEGIN
  IF (NEW.round_id, NEW.timezone) IS DISTINCT FROM (OLD.round_id, OLD.timezone) THEN
    RAISE EXCEPTION 'A vote stays with its round.' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'draft' AND NEW.status IN ('set', 'cancelled'))
    OR (OLD.status = 'set' AND NEW.status = 'draft' AND OLD.opens_at > at)
    OR (OLD.status = 'set' AND NEW.status = 'cancelled')
    OR (OLD.status = 'set' AND NEW.status = 'counted' AND OLD.closes_at <= at)
    OR (OLD.status = 'counted' AND NEW.status IN ('confirmed', 'cancelled'))
    OR (OLD.status = 'confirmed' AND NEW.status IN ('counted', 'published', 'cancelled'))) THEN
    RAISE EXCEPTION 'A vote does not go from % to %.', OLD.status, NEW.status
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF OLD.status <> 'draft'
     AND (NEW.title, NEW.introduction, NEW.eligibility, NEW.kind, NEW.max_choices,
          NEW.budget_minor, NEW.opens_at, NEW.sign_up, NEW.postcode_areas)
         IS DISTINCT FROM
         (OLD.title, OLD.introduction, OLD.eligibility, OLD.kind, OLD.max_choices,
          OLD.budget_minor, OLD.opens_at, OLD.sign_up, OLD.postcode_areas) THEN
    RAISE EXCEPTION 'What voters see is fixed once the vote is set.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF OLD.status <> 'draft' AND NEW.closes_at <> OLD.closes_at
     AND (OLD.closes_at <= at OR NEW.closes_at < at) THEN
    RAISE EXCEPTION 'Voting that has closed stays closed.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.status = 'set' AND OLD.status = 'draft' AND NEW.closes_at <= at THEN
    RAISE EXCEPTION 'Voting has to close in the future.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF OLD.status = 'published' AND NEW.outcome_note <> OLD.outcome_note THEN
    RAISE EXCEPTION 'A published outcome never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_vote BEFORE UPDATE ON grants.vote
  FOR EACH ROW EXECUTE FUNCTION grants.keep_vote();
CREATE FUNCTION grants.start_vote_as_draft()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  NEW.status := 'draft';
  NEW.reminded_at := NULL;
  RETURN NEW;
END
$function$;
CREATE TRIGGER start_vote_as_draft BEFORE INSERT ON grants.vote
  FOR EACH ROW EXECUTE FUNCTION grants.start_vote_as_draft();

GRANT SELECT,
      INSERT (tenant_id, round_id, title, introduction, eligibility, kind, max_choices,
              budget_minor, opens_at, closes_at, timezone, sign_up, postcode_areas,
              keep_voters_days, created_by, updated_by),
      UPDATE (title, introduction, eligibility, kind, max_choices, budget_minor, opens_at,
              closes_at, sign_up, postcode_areas, keep_voters_days, status, outcome_note,
              reminded_at, updated_by)
   ON grants.vote TO app_api;
GRANT SELECT ON grants.vote TO app_worker;

-- An application on the ballot, in words staff wrote for voters.
CREATE TABLE grants.vote_option (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vote_id uuid NOT NULL,
  application_id uuid NOT NULL,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 100),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  summary text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 2000),
  cost_minor bigint CHECK (cost_minor BETWEEN 1 AND 9007199254740991),
  -- Staff's word that the applicant agreed to what voters will read.
  agreed boolean NOT NULL DEFAULT false,
  goes_forward boolean,
  outcome_reason text NOT NULL DEFAULT '' CHECK (char_length(outcome_reason) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT vote_option_once UNIQUE (tenant_id, vote_id, application_id),
  CONSTRAINT vote_option_position UNIQUE (tenant_id, vote_id, position) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id, vote_id) REFERENCES grants.vote (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX vote_option_application ON grants.vote_option (tenant_id, application_id);
CREATE INDEX vote_option_created_by ON grants.vote_option (tenant_id, created_by);
CREATE INDEX vote_option_updated_by ON grants.vote_option (tenant_id, updated_by);
SELECT app.enable_tenant_rls('grants.vote_option');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.vote_option
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON grants.vote_option
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- The ballot paper is written while the vote is a draft. The outcome goes on
-- between the count and publishing.
CREATE FUNCTION grants.keep_vote_option()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  this_tenant CONSTANT uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
  this_vote CONSTANT uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.vote_id ELSE NEW.vote_id END;
  stage text;
  vote_round uuid;
BEGIN
  IF TG_OP = 'INSERT' AND this_tenant IS DISTINCT FROM app.current_tenant_id() THEN
    RAISE EXCEPTION 'An option belongs to the current organisation.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT v.status, v.round_id INTO stage, vote_round
    FROM grants.vote v WHERE v.tenant_id = this_tenant AND v.id = this_vote;
  IF TG_OP = 'INSERT' THEN
    NEW.goes_forward := NULL;
    PERFORM FROM grants.application a
     WHERE a.tenant_id = this_tenant AND a.id = NEW.application_id AND a.round_id = vote_round;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'An option is an application in the vote''s round.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.vote_id, NEW.application_id, NEW.position, NEW.title, NEW.summary,
                           NEW.cost_minor, NEW.agreed)
                          IS NOT DISTINCT FROM
                          (OLD.vote_id, OLD.application_id, OLD.position, OLD.title, OLD.summary,
                           OLD.cost_minor, OLD.agreed) THEN
    IF stage NOT IN ('counted', 'confirmed') THEN
      RAISE EXCEPTION 'The outcome goes on after the count and before it is published.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    RETURN NEW;
  END IF;
  IF stage IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'The ballot paper is fixed once the vote is set.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$function$;
CREATE TRIGGER keep_vote_option BEFORE INSERT OR UPDATE OR DELETE ON grants.vote_option
  FOR EACH ROW EXECUTE FUNCTION grants.keep_vote_option();

GRANT SELECT, DELETE,
      INSERT (tenant_id, vote_id, application_id, position, title, summary, cost_minor, agreed,
              created_by, updated_by),
      UPDATE (position, title, summary, cost_minor, agreed, goes_forward, outcome_reason,
              updated_by)
   ON grants.vote_option TO app_api;

-- The register. A voter is a person's address, or a code printed for whoever
-- is handed it. Nothing here says whether they voted: that is the mark's.
CREATE TABLE grants.vote_voter (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vote_id uuid NOT NULL,
  route text NOT NULL CHECK (route IN ('list', 'sign_up', 'code')),
  email text CHECK (char_length(email) <= 254),
  -- The address in lower case and without a +tag: one address, one voter.
  email_key text CHECK (char_length(email_key) <= 254),
  name text NOT NULL DEFAULT '' CHECK (char_length(name) <= 200),
  -- Which pile of printed codes, such as the event it went to.
  batch text NOT NULL DEFAULT '' CHECK (char_length(batch) <= 100),
  key_hash bytea CHECK (octet_length(key_hash) = 32),
  link_state text NOT NULL DEFAULT 'none' CHECK (link_state IN ('none', 'waiting', 'sent', 'failed')),
  links_sent integer NOT NULL DEFAULT 0 CHECK (links_sent >= 0),
  link_sent_at timestamptz,
  -- Taken off before voting opened: no address, no key, and not counted.
  removed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, vote_id, id),
  CONSTRAINT vote_voter_address_once UNIQUE (tenant_id, vote_id, email_key),
  CONSTRAINT vote_voter_key_once UNIQUE (tenant_id, vote_id, key_hash),
  CONSTRAINT vote_voter_address CHECK ((email IS NULL) = (email_key IS NULL)),
  CONSTRAINT vote_voter_code CHECK (route <> 'code' OR (email IS NULL AND name = '')),
  CONSTRAINT vote_voter_removed
    CHECK (NOT removed OR (email IS NULL AND name = '' AND key_hash IS NULL)),
  CONSTRAINT vote_voter_adder CHECK ((created_by IS NULL) = (route = 'sign_up')),
  FOREIGN KEY (tenant_id, vote_id) REFERENCES grants.vote (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX vote_voter_created_by ON grants.vote_voter (tenant_id, created_by)
  WHERE created_by IS NOT NULL;
CREATE INDEX vote_voter_created_at ON grants.vote_voter (tenant_id, created_at);
SELECT app.enable_tenant_rls('grants.vote_voter');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.vote_voter
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();

-- Nobody signs up by the staff's route, joins a vote that is over, or is
-- taken off once voting has opened. A person's details may go at any time:
-- the row stays, so the count still agrees.
CREATE FUNCTION grants.keep_vote_voter()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  stage text;
  opens timestamptz;
  closes timestamptz;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.vote_id, NEW.route, NEW.batch) IS DISTINCT FROM (OLD.vote_id, OLD.route, OLD.batch)
       OR (NEW.email IS NOT NULL AND NEW.email IS DISTINCT FROM OLD.email)
       OR (NEW.name <> '' AND NEW.name <> OLD.name)
       OR (OLD.removed AND NOT NEW.removed) THEN
      RAISE EXCEPTION 'A voter keeps their vote and address.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF NEW.removed = OLD.removed THEN
      RETURN NEW;
    END IF;
  ELSIF current_user = 'app_api' AND NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() THEN
    RAISE EXCEPTION 'A voter belongs to the current organisation.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT v.status, v.opens_at, v.closes_at INTO stage, opens, closes
    FROM grants.vote v WHERE v.tenant_id = NEW.tenant_id AND v.id = NEW.vote_id;
  IF TG_OP = 'UPDATE' AND NOT (stage = 'draft' OR opens > pg_catalog.now()) THEN
    RAISE EXCEPTION 'Nobody is taken off the register once voting has opened.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF stage NOT IN ('draft', 'set') OR closes <= pg_catalog.now() THEN
    RAISE EXCEPTION 'The register closes when voting does.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_vote_voter BEFORE INSERT OR UPDATE ON grants.vote_voter
  FOR EACH ROW EXECUTE FUNCTION grants.keep_vote_voter();

GRANT SELECT (tenant_id, id, vote_id, route, email, email_key, name, batch, link_state, removed,
              created_at, created_by),
      INSERT (tenant_id, vote_id, route, email, email_key, name, batch, key_hash, created_by),
      UPDATE (email, email_key, name, key_hash, link_state, removed)
   ON grants.vote_voter TO app_api;
GRANT SELECT, DELETE, UPDATE (key_hash, link_state, links_sent, link_sent_at)
   ON grants.vote_voter TO app_worker;
CREATE POLICY signed_up_by_function ON grants.vote_voter AS RESTRICTIVE FOR INSERT
  TO app_api WITH CHECK (route <> 'sign_up');
-- The worker removes a register once its time is up, and never before.
CREATE POLICY kept_until ON grants.vote_voter AS RESTRICTIVE FOR DELETE
  TO app_worker
  USING (created_at < now() - interval '365 days'
         OR EXISTS (SELECT FROM grants.vote v
                     WHERE v.tenant_id = vote_voter.tenant_id AND v.id = vote_voter.vote_id
                       AND v.closes_at + make_interval(days => v.keep_voters_days) < now()));

-- That a voter has voted: one row at most for each.
CREATE TABLE grants.vote_mark (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vote_id uuid NOT NULL,
  voter_id uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT vote_mark_once UNIQUE (tenant_id, voter_id),
  FOREIGN KEY (tenant_id, vote_id, voter_id)
    REFERENCES grants.vote_voter (tenant_id, vote_id, id) ON DELETE CASCADE
);
CREATE INDEX vote_mark_vote ON grants.vote_mark (tenant_id, vote_id);
SELECT app.enable_tenant_rls('grants.vote_mark');
SELECT app.deny_command('grants.vote_mark', 'INSERT');
SELECT app.deny_command('grants.vote_mark', 'UPDATE');
SELECT app.deny_command('grants.vote_mark', 'DELETE');
GRANT SELECT ON grants.vote_mark TO app_api, app_worker;

-- A ballot: which vote, and what was chosen. Nothing joins it to a voter or
-- says when it was cast. A ranked ballot's order is the voter's.
CREATE TABLE grants.vote_ballot (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vote_id uuid NOT NULL,
  choices uuid[] NOT NULL CHECK (cardinality(choices) BETWEEN 1 AND 100),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, vote_id) REFERENCES grants.vote (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX vote_ballot_vote ON grants.vote_ballot (tenant_id, vote_id);
SELECT app.enable_tenant_rls('grants.vote_ballot');
SELECT app.deny_command('grants.vote_ballot', 'INSERT');
SELECT app.deny_command('grants.vote_ballot', 'UPDATE');
SELECT app.deny_command('grants.vote_ballot', 'DELETE');
GRANT SELECT ON grants.vote_ballot TO app_api;

-- Hidden while voting is open, even from a query that asks.
CREATE POLICY once_closed ON grants.vote_mark AS RESTRICTIVE FOR SELECT
  TO app_api
  USING (EXISTS (SELECT FROM grants.vote v
                  WHERE v.tenant_id = vote_mark.tenant_id AND v.id = vote_mark.vote_id
                    AND v.status <> 'draft' AND v.closes_at <= now()));
CREATE POLICY once_closed ON grants.vote_ballot AS RESTRICTIVE FOR SELECT
  TO app_api
  USING (EXISTS (SELECT FROM grants.vote v
                  WHERE v.tenant_id = vote_ballot.tenant_id AND v.id = vote_ballot.vote_id
                    AND v.status <> 'draft' AND v.closes_at <= now()));

-- How many voted each day, which staff see while voting is open.
CREATE TABLE grants.vote_day (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vote_id uuid NOT NULL,
  day date NOT NULL,
  ballots integer NOT NULL CHECK (ballots >= 1),
  UNIQUE (tenant_id, id),
  CONSTRAINT vote_day_once UNIQUE (tenant_id, vote_id, day),
  FOREIGN KEY (tenant_id, vote_id) REFERENCES grants.vote (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('grants.vote_day');
SELECT app.deny_command('grants.vote_day', 'INSERT');
SELECT app.deny_command('grants.vote_day', 'UPDATE');
SELECT app.deny_command('grants.vote_day', 'DELETE');
GRANT SELECT ON grants.vote_day TO app_api;

-- Every count ever made. Counting again adds one; none is changed or removed.
CREATE TABLE grants.vote_count (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vote_id uuid NOT NULL,
  number integer NOT NULL CHECK (number >= 1),
  voters integer NOT NULL CHECK (voters >= 0),
  marks integer NOT NULL CHECK (marks >= 0),
  ballots integer NOT NULL CHECK (ballots >= 0),
  audited integer NOT NULL CHECK (audited >= 0),
  results jsonb NOT NULL CHECK (jsonb_typeof(results) = 'array'),
  digest bytea NOT NULL CHECK (octet_length(digest) = 32),
  counted_at timestamptz NOT NULL DEFAULT now(),
  counted_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT vote_count_number UNIQUE (tenant_id, vote_id, number),
  FOREIGN KEY (tenant_id, vote_id) REFERENCES grants.vote (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, counted_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX vote_count_counted_by ON grants.vote_count (tenant_id, counted_by);
SELECT app.enable_tenant_rls('grants.vote_count');
SELECT app.deny_command('grants.vote_count', 'UPDATE');
SELECT app.deny_command('grants.vote_count', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, vote_id, number, voters, marks, ballots, audited, results, digest,
              counted_by)
   ON grants.vote_count TO app_api;

-- The voting page. code is ok or not_found, and page is null for the second.
-- voter answers for the key given: ready, voted or unknown.
CREATE FUNCTION grants.public_vote(slug text, vote_id uuid, key_hash bytea,
                                   OUT code text, OUT page jsonb)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  WITH shown AS (
    SELECT v.tenant_id, v.id, v.title, v.introduction, v.eligibility, v.kind, v.max_choices,
           v.budget_minor, v.opens_at, v.closes_at, v.timezone, v.sign_up, v.postcode_areas,
           v.status, v.outcome_note, t.name AS funder, r.currency
      FROM app.tenant AS t
      JOIN app.tenant_module AS m ON m.tenant_id = t.id
      JOIN grants.vote AS v ON v.tenant_id = t.id
      JOIN grants.round AS r ON r.tenant_id = v.tenant_id AND r.id = v.round_id
     WHERE t.slug = public_vote.slug AND t.status = 'active'
       AND m.module = 'grants' AND m.enabled
       AND v.id = public_vote.vote_id AND v.status <> 'draft')
  SELECT CASE WHEN s.id IS NULL THEN 'not_found' ELSE 'ok' END,
         CASE WHEN s.id IS NULL THEN NULL ELSE pg_catalog.jsonb_build_object(
           'funder', s.funder, 'title', s.title, 'introduction', s.introduction,
           'eligibility', s.eligibility, 'kind', s.kind, 'maxChoices', s.max_choices,
           'budgetMinor', s.budget_minor, 'currency', s.currency,
           'opensAt', s.opens_at, 'closesAt', s.closes_at, 'timeZone', s.timezone,
           'signUp', s.sign_up, 'asksPostcode', pg_catalog.cardinality(s.postcode_areas) > 0,
           'state', CASE WHEN s.status IN ('cancelled', 'published') THEN s.status
                         WHEN s.opens_at > pg_catalog.now() THEN 'upcoming'
                         WHEN s.closes_at > pg_catalog.now() THEN 'open'
                         ELSE 'closed' END,
           'voter', CASE WHEN public_vote.key_hash IS NULL THEN NULL ELSE COALESCE(
             (SELECT CASE WHEN k.voter_id IS NULL THEN 'ready' ELSE 'voted' END
                FROM grants.vote_voter AS p
                LEFT JOIN grants.vote_mark AS k ON k.tenant_id = p.tenant_id AND k.voter_id = p.id
               WHERE p.tenant_id = s.tenant_id AND p.vote_id = s.id
                 AND p.key_hash = public_vote.key_hash), 'unknown') END,
           'options', (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                                'id', o.id, 'title', o.title, 'summary', o.summary,
                                'costMinor', o.cost_minor,
                                'goesForward', CASE WHEN s.status = 'published' THEN o.goes_forward END)
                              ORDER BY o.position), '[]')
                         FROM grants.vote_option AS o
                        WHERE o.tenant_id = s.tenant_id AND o.vote_id = s.id),
           'results', CASE WHEN s.status = 'published' THEN
             (SELECT pg_catalog.jsonb_build_object('ballots', c.ballots, 'voters', c.voters,
                                                   'options', c.results)
                FROM grants.vote_count AS c
               WHERE c.tenant_id = s.tenant_id AND c.vote_id = s.id
               ORDER BY c.number DESC LIMIT 1) END,
           'outcomeNote', CASE WHEN s.status = 'published' THEN s.outcome_note END) END
    FROM (SELECT) AS one
    LEFT JOIN shown AS s ON true;
END;

-- Gives a voter a key: a new voter where people may sign up, or one already
-- on the register who has lost their link. The caller answers the same words
-- whatever comes back, and emails only the address given.
CREATE FUNCTION grants.join_vote(slug text, vote_id uuid, email text, email_key text,
                                 outward_code text, key_hash bytea, request_id uuid,
                                 OUT code text, OUT funder text, OUT title text,
                                 OUT opens_at timestamptz, OUT closes_at timestamptz,
                                 OUT timezone text, OUT formats text)
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  this record;
  voter record;
  new_voter uuid;
BEGIN
  SELECT t.name AS funder, t.formats, v.tenant_id, v.id, v.title, v.opens_at, v.closes_at, v.timezone,
         v.sign_up, v.postcode_areas INTO this
    FROM app.tenant t
    JOIN app.tenant_module m ON m.tenant_id = t.id AND m.module = 'grants' AND m.enabled
    JOIN grants.vote v ON v.tenant_id = t.id
   WHERE t.slug = join_vote.slug AND t.status = 'active'
     AND v.id = join_vote.vote_id AND v.status = 'set';
  IF NOT FOUND OR join_vote.email IS NULL OR join_vote.email_key IS NULL
     OR join_vote.key_hash IS NULL OR join_vote.request_id IS NULL THEN
    code := 'not_found';
    RETURN;
  END IF;
  funder := this.funder;
  title := this.title;
  opens_at := this.opens_at;
  closes_at := this.closes_at;
  timezone := this.timezone;
  formats := this.formats;
  IF this.closes_at <= pg_catalog.now() THEN
    code := 'closed';
    RETURN;
  END IF;

  -- A second pass finds the voter whose address the first pass's insert met.
  FOR attempt IN 1..2 LOOP
    SELECT p.id, p.links_sent, p.link_sent_at,
           EXISTS (SELECT FROM grants.vote_mark k
                    WHERE k.tenant_id = p.tenant_id AND k.voter_id = p.id) AS voted
      INTO voter
      FROM grants.vote_voter p
     WHERE p.tenant_id = this.tenant_id AND p.vote_id = this.id
       AND p.email_key = join_vote.email_key;
    IF FOUND THEN
      IF voter.voted THEN
        code := 'voted';
      ELSIF voter.links_sent >= 10
         OR voter.link_sent_at > pg_catalog.now() - interval '2 minutes' THEN
        code := 'wait';
      ELSE
        UPDATE grants.vote_voter p
           SET key_hash = join_vote.key_hash, link_state = 'sent',
               links_sent = p.links_sent + 1, link_sent_at = pg_catalog.now()
         WHERE p.tenant_id = this.tenant_id AND p.id = voter.id;
        code := 'ok';
      END IF;
      RETURN;
    END IF;
    IF NOT this.sign_up THEN
      code := 'unknown';
      RETURN;
    END IF;
    IF pg_catalog.cardinality(this.postcode_areas) > 0
       AND NOT EXISTS (SELECT FROM pg_catalog.unnest(this.postcode_areas) AS area
                        WHERE join_vote.outward_code = area
                           OR (area ~ '^[A-Z]+$'
                               AND join_vote.outward_code ~ ('^' || area || '[0-9]'))) THEN
      code := 'outside';
      RETURN;
    END IF;
    BEGIN
      INSERT INTO grants.vote_voter (tenant_id, vote_id, route, email, email_key, key_hash,
                                     link_state, links_sent, link_sent_at)
      VALUES (this.tenant_id, this.id, 'sign_up', join_vote.email, join_vote.email_key,
              join_vote.key_hash, 'sent', 1, pg_catalog.now())
      RETURNING id INTO new_voter;
      INSERT INTO app.audit_event (tenant_id, request_id, actor_kind, action, entity_type,
                                   entity_id, changes)
      VALUES (this.tenant_id, join_vote.request_id, 'system', 'grants.vote.voter_signed_up',
              'grants.vote', this.id,
              pg_catalog.jsonb_build_object('grants.vote_voter.id',
                pg_catalog.jsonb_build_object('after', new_voter)));
      code := 'ok';
      RETURN;
    EXCEPTION WHEN unique_violation THEN
      NULL;
    END;
  END LOOP;
  RAISE EXCEPTION 'An address met a voter this transaction cannot see.'
    USING ERRCODE = 'serialization_failure';
END
$function$;

-- Casts one ballot. The mark's constraint stops a second, even at the same moment.
-- The shared lock lets a count, which takes it alone, wait for every ballot
-- already on its way; the time is read after it, by the clock and not by when
-- the transaction began.
CREATE FUNCTION grants.cast_vote(slug text, vote_id uuid, key_hash bytea, choices uuid[],
                                 request_id uuid)
  RETURNS text
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  this record;
  voter uuid;
  given CONSTANT integer := pg_catalog.cardinality(cast_vote.choices);
  known integer;
  cost numeric;
BEGIN
  IF cast_vote.key_hash IS NULL OR cast_vote.choices IS NULL OR cast_vote.request_id IS NULL THEN
    RETURN 'not_found';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtextextended('grants.vote:' || cast_vote.vote_id::text, 0));
  SELECT v.tenant_id, v.id, v.kind, v.max_choices, v.budget_minor, v.opens_at, v.closes_at,
         v.timezone INTO this
    FROM app.tenant t
    JOIN app.tenant_module m ON m.tenant_id = t.id AND m.module = 'grants' AND m.enabled
    JOIN grants.vote v ON v.tenant_id = t.id
   WHERE t.slug = cast_vote.slug AND t.status = 'active'
     AND v.id = cast_vote.vote_id AND v.status = 'set';
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;
  IF this.opens_at > pg_catalog.clock_timestamp() THEN
    RETURN 'not_open';
  END IF;
  IF this.closes_at <= pg_catalog.clock_timestamp() THEN
    RETURN 'closed';
  END IF;
  SELECT p.id INTO voter
    FROM grants.vote_voter p
   WHERE p.tenant_id = this.tenant_id AND p.vote_id = this.id
     AND p.key_hash = cast_vote.key_hash;
  IF NOT FOUND THEN
    RETURN 'unknown';
  END IF;

  SELECT pg_catalog.count(*), COALESCE(pg_catalog.sum(o.cost_minor), 0) INTO known, cost
    FROM grants.vote_option o
   WHERE o.tenant_id = this.tenant_id AND o.vote_id = this.id AND o.id = ANY (cast_vote.choices);
  IF given < 1 OR known <> given
     OR (this.kind = 'one' AND given <> 1)
     OR (this.max_choices IS NOT NULL AND given > this.max_choices)
     OR (this.kind = 'budget' AND cost > this.budget_minor) THEN
    RETURN 'invalid';
  END IF;

  BEGIN
    INSERT INTO grants.vote_mark (tenant_id, voter_id, vote_id)
    VALUES (this.tenant_id, voter, this.id);
  EXCEPTION WHEN unique_violation THEN
    RETURN 'voted';
  END;
  -- Order means something only on a ranked ballot; elsewhere it could tell
  -- one voter's habit from another's, so it goes.
  INSERT INTO grants.vote_ballot (tenant_id, vote_id, choices)
  VALUES (this.tenant_id, this.id,
          CASE WHEN this.kind = 'ranked' THEN cast_vote.choices
               ELSE ARRAY(SELECT c FROM pg_catalog.unnest(cast_vote.choices) AS c ORDER BY c) END);
  INSERT INTO grants.vote_day AS d (tenant_id, vote_id, day, ballots)
  VALUES (this.tenant_id, this.id,
          (pg_catalog.clock_timestamp() AT TIME ZONE this.timezone)::date, 1)
  ON CONFLICT ON CONSTRAINT vote_day_once DO UPDATE SET ballots = d.ballots + 1;
  -- Names the vote and nothing else (ADR 0068).
  INSERT INTO app.audit_event (tenant_id, request_id, actor_kind, action, entity_type, entity_id,
                               changes)
  VALUES (this.tenant_id, cast_vote.request_id, 'system', 'grants.vote.ballot_cast',
          'grants.vote', this.id, '{}');
  RETURN 'ok';
END
$function$;

-- The owners' rights: only the columns each reads or writes, with a policy
-- naming it on each table, since they run with no tenant set.
GRANT USAGE ON SCHEMA app, grants
   TO owner_grants_public_vote, owner_grants_join_vote, owner_grants_cast_vote;
GRANT EXECUTE ON FUNCTION app.current_tenant_id()
   TO owner_grants_public_vote, owner_grants_join_vote, owner_grants_cast_vote;
GRANT SELECT (id, slug, name, status) ON app.tenant
   TO owner_grants_public_vote, owner_grants_join_vote;
-- Whose way of writing dates the email that carries a link follows.
GRANT SELECT (formats) ON app.tenant TO owner_grants_join_vote;
GRANT SELECT (id, slug, status) ON app.tenant TO owner_grants_cast_vote;
GRANT SELECT (tenant_id, module, enabled) ON app.tenant_module
   TO owner_grants_public_vote, owner_grants_join_vote, owner_grants_cast_vote;
GRANT SELECT (tenant_id, id, currency) ON grants.round TO owner_grants_public_vote;
GRANT SELECT (tenant_id, id, round_id, title, introduction, eligibility, kind, max_choices,
              budget_minor, opens_at, closes_at, timezone, sign_up, postcode_areas, status,
              outcome_note)
   ON grants.vote TO owner_grants_public_vote;
GRANT SELECT (tenant_id, id, title, opens_at, closes_at, timezone, sign_up, postcode_areas, status)
   ON grants.vote TO owner_grants_join_vote;
GRANT SELECT (tenant_id, id, kind, max_choices, budget_minor, opens_at, closes_at, timezone, status)
   ON grants.vote TO owner_grants_cast_vote;
GRANT SELECT (tenant_id, id, vote_id, position, title, summary, cost_minor, goes_forward)
   ON grants.vote_option TO owner_grants_public_vote;
GRANT SELECT (tenant_id, id, vote_id, cost_minor) ON grants.vote_option TO owner_grants_cast_vote;
GRANT SELECT (tenant_id, id, vote_id, key_hash) ON grants.vote_voter
   TO owner_grants_public_vote, owner_grants_cast_vote;
GRANT SELECT (tenant_id, id, vote_id, email_key, links_sent, link_sent_at),
      INSERT (tenant_id, vote_id, route, email, email_key, key_hash, link_state, links_sent,
              link_sent_at),
      UPDATE (key_hash, link_state, links_sent, link_sent_at)
   ON grants.vote_voter TO owner_grants_join_vote;
GRANT SELECT (tenant_id, voter_id) ON grants.vote_mark
   TO owner_grants_public_vote, owner_grants_join_vote;
GRANT INSERT (tenant_id, voter_id, vote_id) ON grants.vote_mark TO owner_grants_cast_vote;
GRANT INSERT (tenant_id, vote_id, choices) ON grants.vote_ballot TO owner_grants_cast_vote;
GRANT SELECT (tenant_id, vote_id, day, ballots), INSERT (tenant_id, vote_id, day, ballots),
      UPDATE (ballots)
   ON grants.vote_day TO owner_grants_cast_vote;
GRANT SELECT (tenant_id, vote_id, number, voters, ballots, results) ON grants.vote_count
   TO owner_grants_public_vote;
GRANT SELECT (tenant_id, policy, days) ON app.retention_policy
   TO owner_grants_join_vote, owner_grants_cast_vote;
GRANT INSERT (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
   ON app.audit_event TO owner_grants_join_vote, owner_grants_cast_vote;

CREATE POLICY public_vote_select ON app.tenant FOR SELECT
  TO owner_grants_public_vote USING (status = 'active');
CREATE POLICY public_vote_select ON app.tenant_module FOR SELECT
  TO owner_grants_public_vote USING (module = 'grants');
CREATE POLICY public_vote_select ON grants.round FOR SELECT
  TO owner_grants_public_vote USING (true);
CREATE POLICY public_vote_select ON grants.vote FOR SELECT
  TO owner_grants_public_vote USING (status <> 'draft');
CREATE POLICY public_vote_select ON grants.vote_option FOR SELECT
  TO owner_grants_public_vote USING (true);
CREATE POLICY public_vote_select ON grants.vote_voter FOR SELECT
  TO owner_grants_public_vote USING (true);
CREATE POLICY public_vote_select ON grants.vote_mark FOR SELECT
  TO owner_grants_public_vote USING (true);
CREATE POLICY public_vote_select ON grants.vote_count FOR SELECT
  TO owner_grants_public_vote USING (true);

CREATE POLICY join_vote_select ON app.tenant FOR SELECT
  TO owner_grants_join_vote USING (status = 'active');
CREATE POLICY join_vote_select ON app.tenant_module FOR SELECT
  TO owner_grants_join_vote USING (module = 'grants');
CREATE POLICY join_vote_select ON grants.vote FOR SELECT
  TO owner_grants_join_vote USING (status = 'set');
CREATE POLICY join_vote_select ON grants.vote_voter FOR SELECT
  TO owner_grants_join_vote USING (true);
CREATE POLICY join_vote_insert ON grants.vote_voter FOR INSERT
  TO owner_grants_join_vote WITH CHECK (route = 'sign_up');
CREATE POLICY join_vote_update ON grants.vote_voter FOR UPDATE
  TO owner_grants_join_vote USING (email_key IS NOT NULL) WITH CHECK (email_key IS NOT NULL);
CREATE POLICY join_vote_select ON grants.vote_mark FOR SELECT
  TO owner_grants_join_vote USING (true);
CREATE POLICY join_vote_select ON app.retention_policy FOR SELECT
  TO owner_grants_join_vote USING (policy = 'audit');
CREATE POLICY join_vote_insert ON app.audit_event FOR INSERT
  TO owner_grants_join_vote
  WITH CHECK (action = 'grants.vote.voter_signed_up' AND actor_kind = 'system'
              AND entity_type = 'grants.vote');

CREATE POLICY cast_vote_select ON app.tenant FOR SELECT
  TO owner_grants_cast_vote USING (status = 'active');
CREATE POLICY cast_vote_select ON app.tenant_module FOR SELECT
  TO owner_grants_cast_vote USING (module = 'grants');
CREATE POLICY cast_vote_select ON grants.vote FOR SELECT
  TO owner_grants_cast_vote USING (status = 'set');
CREATE POLICY cast_vote_select ON grants.vote_option FOR SELECT
  TO owner_grants_cast_vote USING (true);
CREATE POLICY cast_vote_select ON grants.vote_voter FOR SELECT
  TO owner_grants_cast_vote USING (true);
CREATE POLICY cast_vote_insert ON grants.vote_mark FOR INSERT
  TO owner_grants_cast_vote WITH CHECK (true);
CREATE POLICY cast_vote_insert ON grants.vote_ballot FOR INSERT
  TO owner_grants_cast_vote WITH CHECK (true);
CREATE POLICY cast_vote_select ON grants.vote_day FOR SELECT
  TO owner_grants_cast_vote USING (true);
CREATE POLICY cast_vote_insert ON grants.vote_day FOR INSERT
  TO owner_grants_cast_vote WITH CHECK (ballots = 1);
CREATE POLICY cast_vote_update ON grants.vote_day FOR UPDATE
  TO owner_grants_cast_vote USING (true) WITH CHECK (true);
CREATE POLICY cast_vote_select ON app.retention_policy FOR SELECT
  TO owner_grants_cast_vote USING (policy = 'audit');
CREATE POLICY cast_vote_insert ON app.audit_event FOR INSERT
  TO owner_grants_cast_vote
  WITH CHECK (action = 'grants.vote.ballot_cast' AND actor_kind = 'system'
              AND entity_type = 'grants.vote' AND changes = '{}');

REVOKE ALL ON FUNCTION grants.public_vote(text, uuid, bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION grants.join_vote(text, uuid, text, text, text, bytea, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION grants.cast_vote(text, uuid, bytea, uuid[], uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION grants.public_vote(text, uuid, bytea) TO app_api;
GRANT EXECUTE ON FUNCTION grants.join_vote(text, uuid, text, text, text, bytea, uuid) TO app_api;
GRANT EXECUTE ON FUNCTION grants.cast_vote(text, uuid, bytea, uuid[], uuid) TO app_api;
GRANT CREATE ON SCHEMA grants
   TO owner_grants_public_vote, owner_grants_join_vote, owner_grants_cast_vote;
ALTER FUNCTION grants.public_vote(text, uuid, bytea) OWNER TO owner_grants_public_vote;
ALTER FUNCTION grants.join_vote(text, uuid, text, text, text, bytea, uuid)
  OWNER TO owner_grants_join_vote;
ALTER FUNCTION grants.cast_vote(text, uuid, bytea, uuid[], uuid) OWNER TO owner_grants_cast_vote;
REVOKE CREATE ON SCHEMA grants
  FROM owner_grants_public_vote, owner_grants_join_vote, owner_grants_cast_vote;

-- The warehouse reads what a vote was and how many took part. The voters'
-- table is not in it.
GRANT SELECT (tenant_id, id, round_id, kind, status, opens_at, closes_at) ON grants.vote
   TO app_warehouse;
GRANT SELECT (tenant_id, vote_id, number, voters, ballots) ON grants.vote_count TO app_warehouse;

-- Emailing voters: one job finds who an ask is for, then one job each. The
-- exclusive policy allows one waiting job for a vote's ask, or for a voter
-- (see 0045).
SELECT pgboss.create_queue('grants.vote_links.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('grants.vote_links',
  '{"policy": "exclusive", "deadLetter": "grants.vote_links.dead"}');
SELECT pgboss.create_queue('grants.vote_link.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('grants.vote_link',
  '{"policy": "exclusive", "deadLetter": "grants.vote_link.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('grants.vote_links.dead', 'tenant'), ('grants.vote_links', 'tenant'),
         ('grants.vote_link.dead', 'tenant'), ('grants.vote_link', 'tenant');
