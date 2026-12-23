-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0438, up: the cases schema (ADR 0016, ADR 0081): the people an
-- organisation supports, and their cases from referral to close. Lists and
-- caps copy modules/cases/src/contracts; test/cases/contracts.test.ts reads
-- them back.
--
-- A case is the first restrictable record (ADR 0037). It is restricted by
-- default: only the members and teams in cases.case_access reach it, and
-- the restrictive policies below hold that whatever the server does. Only a
-- read counts emergency access.
--
-- cases.case_access records who; the rest of the schema hangs off the case
-- and carries the same policies. cases.client holds the person's own
-- details, reached through any of their cases.
--
-- Codes such as a referral source or a reason for closing are the
-- organisation's own list, held in cases.setting, so none is checked here
-- beyond its shape. outcome_id and form ids name rows in other tools; no
-- foreign key reaches into another module's schema.
--
-- The migration writes no audit event but for the approved functions at the
-- end, which act where the server cannot see (rule 4).

CREATE SCHEMA cases AUTHORIZATION migrator;
REVOKE ALL ON SCHEMA cases FROM PUBLIC;
GRANT USAGE ON SCHEMA cases TO app_api, app_worker, app_warehouse;

-- ---------------------------------------------------------- how it is set up

-- One row per tenant once it changes anything; the shipped lists are in the
-- contracts until then.
CREATE TABLE cases.setting (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lists jsonb NOT NULL CHECK (jsonb_typeof(lists) = 'object'
    AND octet_length(lists::text) <= 60000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT setting_once UNIQUE (tenant_id),
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('cases.setting');
CREATE TRIGGER set_created_at BEFORE INSERT ON cases.setting
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON cases.setting
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('cases.setting', 'DELETE');

-- A kind of help the organisation gives. `opens_to` says who reaches a new
-- case: the people and teams on it, with the intake team named on every one,
-- or everyone who works on cases.
CREATE TABLE cases.service (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100
    AND name !~ '[[:cntrl:]]' AND name = btrim(name)),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) BETWEEN 0 AND 2000
    AND description !~ '[\u0001-\u0009\u000b-\u001f\u007f]' AND description = btrim(description, E' \n')),
  opens_to text NOT NULL DEFAULT 'people_on_it' CHECK (opens_to IN ('people_on_it', 'everyone')),
  intake_team_id uuid,
  wait_days smallint NOT NULL DEFAULT 28 CHECK (wait_days BETWEEN 1 AND 730),
  contact_days smallint NOT NULL DEFAULT 28 CHECK (contact_days BETWEEN 1 AND 365),
  review_days smallint NOT NULL DEFAULT 90 CHECK (review_days BETWEEN 1 AND 730),
  keep_months smallint NOT NULL DEFAULT 84 CHECK (keep_months BETWEEN 1 AND 1200),
  -- A framework in Impact, whose outcomes a case is closed against.
  framework_id uuid,
  -- A public form in Forms, whose responses wait to be taken in, and which of
  -- its questions fills which box.
  form_id uuid,
  form_fields jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(form_fields) = 'object'
    AND octet_length(form_fields::text) <= 2000),
  position integer NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 1000),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT service_has_people CHECK (opens_to = 'everyone' OR intake_team_id IS NOT NULL),
  FOREIGN KEY (tenant_id, intake_team_id) REFERENCES app.team (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX service_name_unique ON cases.service (tenant_id, lower(name))
  WHERE archived_at IS NULL;
SELECT app.enable_tenant_rls('cases.service');
CREATE TRIGGER set_created_at BEFORE INSERT ON cases.service
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON cases.service
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('cases.service', 'DELETE');

-- An assessment the organisation designs, and its versions. A published
-- version never changes, and an answer stays with the version it was given
-- to (rule 7).
CREATE TABLE cases.assessment_form (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100
    AND name !~ '[[:cntrl:]]' AND name = btrim(name)),
  purpose text NOT NULL DEFAULT '' CHECK (char_length(purpose) BETWEEN 0 AND 300
    AND purpose !~ '[[:cntrl:]]' AND purpose = btrim(purpose)),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX assessment_form_name_unique ON cases.assessment_form (tenant_id, lower(name))
  WHERE archived_at IS NULL;
SELECT app.enable_tenant_rls('cases.assessment_form');
CREATE TRIGGER set_created_at BEFORE INSERT ON cases.assessment_form
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON cases.assessment_form
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('cases.assessment_form', 'DELETE');

CREATE TABLE cases.assessment_version (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  form_id uuid NOT NULL,
  version integer NOT NULL CHECK (version BETWEEN 1 AND 10000),
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'
    AND octet_length(definition::text) <= 262144),
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, form_id, version),
  FOREIGN KEY (tenant_id, form_id) REFERENCES cases.assessment_form (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX assessment_version_draft ON cases.assessment_version (tenant_id, form_id)
  WHERE published_at IS NULL;
SELECT app.enable_tenant_rls('cases.assessment_version');
CREATE TRIGGER set_created_at BEFORE INSERT ON cases.assessment_version
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON cases.assessment_version
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('cases.assessment_version', 'DELETE');

CREATE FUNCTION cases.keep_published()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.published_at IS NOT NULL THEN
    RAISE EXCEPTION 'A published assessment never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.published_at IS NOT NULL THEN
    NEW.published_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_published BEFORE UPDATE ON cases.assessment_version
  FOR EACH ROW EXECUTE FUNCTION cases.keep_published();

-- ------------------------------------------------- the person and their case

-- Someone the organisation supports. Only a name is asked for. person_id is
-- the same person in CRM, set only by someone who can read both, and
-- merged_from the CRM records it was before each merge there, oldest first,
-- so that a chain of merges can be undone one at a time.
CREATE TABLE cases.client (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  given_name text NOT NULL CHECK (char_length(given_name) BETWEEN 1 AND 100
    AND given_name !~ '[[:cntrl:]]' AND given_name = btrim(given_name)),
  family_name text NOT NULL DEFAULT '' CHECK (char_length(family_name) BETWEEN 0 AND 100
    AND family_name !~ '[[:cntrl:]]' AND family_name = btrim(family_name)),
  known_as text NOT NULL DEFAULT '' CHECK (char_length(known_as) BETWEEN 0 AND 100
    AND known_as !~ '[[:cntrl:]]' AND known_as = btrim(known_as)),
  pronouns text NOT NULL DEFAULT '' CHECK (char_length(pronouns) BETWEEN 0 AND 40
    AND pronouns !~ '[[:cntrl:]]' AND pronouns = btrim(pronouns)),
  born_on date CHECK (born_on BETWEEN '1890-01-01' AND '2100-01-01'),
  email text NOT NULL DEFAULT '' CHECK (char_length(email) BETWEEN 0 AND 254
    AND email !~ '[[:cntrl:]]' AND email = btrim(email)),
  phone text NOT NULL DEFAULT '' CHECK (char_length(phone) BETWEEN 0 AND 40
    AND phone !~ '[[:cntrl:]]' AND phone = btrim(phone)),
  address text NOT NULL DEFAULT '' CHECK (char_length(address) BETWEEN 0 AND 500
    AND address !~ '[\u0001-\u0009\u000b-\u001f\u007f]' AND address = btrim(address, E' \n')),
  language text NOT NULL DEFAULT '' CHECK (char_length(language) BETWEEN 0 AND 100
    AND language !~ '[[:cntrl:]]' AND language = btrim(language)),
  -- How it is safe to contact them, and who else to call.
  contact_advice text NOT NULL DEFAULT '' CHECK (char_length(contact_advice) BETWEEN 0 AND 1000
    AND contact_advice !~ '[\u0001-\u0009\u000b-\u001f\u007f]' AND contact_advice = btrim(contact_advice, E' \n')),
  emergency_contact text NOT NULL DEFAULT '' CHECK (char_length(emergency_contact) BETWEEN 0 AND 500
    AND emergency_contact !~ '[\u0001-\u0009\u000b-\u001f\u007f]' AND emergency_contact = btrim(emergency_contact, E' \n')),
  person_id uuid,
  merged_from uuid[] NOT NULL DEFAULT '{}',
  erased_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT client_merged CHECK (cardinality(merged_from) = 0 OR person_id IS NOT NULL),
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX client_person ON cases.client (tenant_id, person_id) WHERE person_id IS NOT NULL;
CREATE INDEX client_name ON cases.client (tenant_id, lower(family_name), lower(given_name), id);
SELECT app.enable_tenant_rls('cases.client');
CREATE TRIGGER set_created_at BEFORE INSERT ON cases.client
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON cases.client
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('cases.client', 'DELETE');

-- Codes for what restricting needs a reason for copy packages/domain's
-- restrictionReasons.
CREATE TABLE cases."case" (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- What people say instead of a name. Random, so that a missing one says nothing.
  reference text NOT NULL CHECK (reference ~ '^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$'),
  client_id uuid NOT NULL,
  service_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'referred'
    CHECK (state IN ('referred', 'waiting', 'open', 'closed', 'declined')),
  restricted boolean NOT NULL DEFAULT false,
  restriction_reason text CHECK (restriction_reason IN (
    'safeguarding', 'legal', 'about_a_colleague', 'conflict_of_interest', 'other')),
  priority text NOT NULL CHECK (priority ~ '^[a-z][a-z0-9_]{0,39}$'),
  referral_reason text NOT NULL CHECK (char_length(referral_reason) BETWEEN 1 AND 5000
    AND referral_reason !~ '[\u0001-\u0009\u000b-\u001f\u007f]'
    AND referral_reason = btrim(referral_reason, E' \n')),
  referral_source text NOT NULL CHECK (referral_source ~ '^[a-z][a-z0-9_]{0,39}$'),
  referred_on date NOT NULL,
  referrer text NOT NULL DEFAULT '' CHECK (char_length(referrer) BETWEEN 0 AND 200
    AND referrer !~ '[[:cntrl:]]' AND referrer = btrim(referrer)),
  referrer_contact text NOT NULL DEFAULT '' CHECK (char_length(referrer_contact) BETWEEN 0 AND 254
    AND referrer_contact !~ '[[:cntrl:]]' AND referrer_contact = btrim(referrer_contact)),
  referrer_organisation_id uuid,
  referrer_merged_from uuid[] NOT NULL DEFAULT '{}',
  -- The response in Forms it was taken in from, once.
  form_response_id uuid,
  opened_on date,
  closed_on date,
  end_reason text CHECK (end_reason ~ '^[a-z][a-z0-9_]{0,39}$'),
  end_summary text NOT NULL DEFAULT '' CHECK (char_length(end_summary) BETWEEN 0 AND 5000
    AND end_summary !~ '[\u0001-\u0009\u000b-\u001f\u007f]' AND end_summary = btrim(end_summary, E' \n')),
  review_on date,
  -- The latest contact with the person, kept by cases.set_last_contact(), so
  -- that a list can ask who has not been heard from without reading the notes.
  last_contact_at timestamptz,
  erased_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT case_reference_unique UNIQUE (tenant_id, reference),
  CONSTRAINT case_opened CHECK (state <> 'open' OR opened_on IS NOT NULL),
  CONSTRAINT case_ended CHECK (
    (state IN ('closed', 'declined')) = (closed_on IS NOT NULL)
    AND (closed_on IS NULL) = (end_reason IS NULL)),
  CONSTRAINT case_restriction CHECK (restricted OR restriction_reason IS NULL),
  FOREIGN KEY (tenant_id, client_id) REFERENCES cases.client (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, service_id) REFERENCES cases.service (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, referrer_organisation_id)
    REFERENCES party.organisation (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT case_referrer_merged CHECK (
    cardinality(referrer_merged_from) = 0 OR referrer_organisation_id IS NOT NULL),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX case_client ON cases."case" (tenant_id, client_id);
CREATE INDEX case_service ON cases."case" (tenant_id, service_id, state);
CREATE INDEX case_state ON cases."case" (tenant_id, state, referred_on, id);
CREATE INDEX case_referrer ON cases."case" (tenant_id, referrer_organisation_id)
  WHERE referrer_organisation_id IS NOT NULL;
CREATE UNIQUE INDEX case_form_response ON cases."case" (tenant_id, form_response_id)
  WHERE form_response_id IS NOT NULL;
SELECT app.enable_tenant_rls('cases."case"');
CREATE TRIGGER set_created_at BEFORE INSERT ON cases."case"
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON cases."case"
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('cases."case"', 'DELETE');

-- A response in Forms that somebody has taken in. It does not say as which
-- case: the list of responses still waiting is read by people who may not
-- open that case, and it has to stay true after the case is erased.
CREATE TABLE cases.taken_response (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  form_response_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT taken_response_once UNIQUE (tenant_id, form_response_id)
);
SELECT app.enable_tenant_rls('cases.taken_response');
CREATE TRIGGER set_created_at BEFORE INSERT ON cases.taken_response
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
SELECT app.deny_command('cases.taken_response', 'UPDATE');
SELECT app.deny_command('cases.taken_response', 'DELETE');

-- Who is on a case. A row for a member or a team: `assigned` puts it in
-- their caseload, `named` lets them open it, and `break_glass` is one
-- grant's hour. Removing a row is how someone comes off a case, and the
-- audit log and cases.case_event keep that they were on it.
CREATE TABLE cases.case_access (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('assigned', 'named', 'break_glass')),
  membership_id uuid,
  team_id uuid,
  break_glass_id uuid UNIQUE,
  record_type text NOT NULL DEFAULT 'cases.case' CHECK (record_type = 'cases.case'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  CONSTRAINT case_access_one CHECK ((membership_id IS NULL) <> (team_id IS NULL)),
  CONSTRAINT case_access_grant CHECK (
    (kind = 'break_glass') = (break_glass_id IS NOT NULL)
    AND (break_glass_id IS NULL OR membership_id IS NOT NULL)),
  FOREIGN KEY (tenant_id, case_id) REFERENCES cases."case" (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, team_id) REFERENCES app.team (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, break_glass_id, membership_id, record_type, case_id)
    REFERENCES app.break_glass (tenant_id, id, membership_id, record_type, record_id)
    ON DELETE RESTRICT
);
CREATE UNIQUE INDEX case_access_member ON cases.case_access (tenant_id, case_id, membership_id)
  WHERE membership_id IS NOT NULL AND kind <> 'break_glass';
CREATE UNIQUE INDEX case_access_team ON cases.case_access (tenant_id, case_id, team_id)
  WHERE team_id IS NOT NULL;
CREATE INDEX case_access_by_member ON cases.case_access (tenant_id, membership_id)
  WHERE membership_id IS NOT NULL;
CREATE INDEX case_access_by_team ON cases.case_access (tenant_id, team_id)
  WHERE team_id IS NOT NULL;
SELECT app.enable_tenant_rls('cases.case_access');
CREATE TRIGGER set_created_at BEFORE INSERT ON cases.case_access
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();

-- ---------------------------------------------------------- who may reach one

-- The cases the transaction's member is named on, themselves or through a
-- team in use, and with a live grant when asked. Returned as a set so that
-- a list checks it once and not once for each row.
CREATE FUNCTION cases.named_cases(with_break_glass boolean)
  RETURNS SETOF uuid
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT a.case_id
    FROM cases.case_access a
   WHERE a.tenant_id = app.current_tenant_id()
     AND a.membership_id = app.current_membership_id()
     AND (a.kind <> 'break_glass' OR (with_break_glass AND EXISTS (
           SELECT FROM app.break_glass g
            WHERE g.tenant_id = a.tenant_id AND g.id = a.break_glass_id
              AND g.expires_at > pg_catalog.now())))
  UNION
  SELECT a.case_id
    FROM cases.case_access a
    JOIN app.team_member m ON m.tenant_id = a.tenant_id AND m.team_id = a.team_id
    JOIN app.team t ON t.tenant_id = a.tenant_id AND t.id = a.team_id
   WHERE a.tenant_id = app.current_tenant_id()
     AND m.membership_id = app.current_membership_id()
     AND m.removed_at IS NULL AND t.archived_at IS NULL;
END;

-- Whether the transaction's member reaches one case: it is not restricted,
-- or they are named on it. False for a case that does not exist, so a
-- missing case and a hidden one fail alike.
CREATE FUNCTION cases.reaches_case(case_id uuid, with_break_glass boolean)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT EXISTS (
    SELECT FROM cases."case" c
     WHERE c.tenant_id = app.current_tenant_id() AND c.id = reaches_case.case_id
       AND (NOT c.restricted OR EXISTS (
             SELECT FROM cases.case_access a
              WHERE a.tenant_id = c.tenant_id AND a.case_id = c.id
                AND ((a.membership_id = app.current_membership_id()
                      AND (a.kind <> 'break_glass' OR (with_break_glass AND EXISTS (
                            SELECT FROM app.break_glass g
                             WHERE g.tenant_id = a.tenant_id AND g.id = a.break_glass_id
                               AND g.expires_at > pg_catalog.now()))))
                     OR EXISTS (
                       SELECT FROM app.team_member m
                         JOIN app.team t ON t.tenant_id = m.tenant_id AND t.id = m.team_id
                        WHERE m.tenant_id = a.tenant_id AND m.team_id = a.team_id
                          AND m.membership_id = app.current_membership_id()
                          AND m.removed_at IS NULL AND t.archived_at IS NULL)))));
END;

-- The clients with a case the member reaches. A client is added without
-- being read back, then the case that lets the member see them.
CREATE FUNCTION cases.reached_clients(with_break_glass boolean)
  RETURNS SETOF uuid
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT c.client_id
    FROM cases."case" c
   WHERE c.tenant_id = app.current_tenant_id()
     AND (NOT c.restricted OR c.id IN (SELECT cases.named_cases(with_break_glass)));
END;

GRANT USAGE ON SCHEMA app, cases
   TO owner_cases_named_cases, owner_cases_reaches_case, owner_cases_reached_clients;
GRANT EXECUTE ON FUNCTION app.current_tenant_id()
   TO owner_cases_named_cases, owner_cases_reaches_case, owner_cases_reached_clients;
GRANT EXECUTE ON FUNCTION app.current_membership_id()
   TO owner_cases_named_cases, owner_cases_reaches_case;
GRANT SELECT (tenant_id, case_id, kind, membership_id, team_id, break_glass_id)
   ON cases.case_access TO owner_cases_named_cases, owner_cases_reaches_case;
GRANT SELECT (tenant_id, id, expires_at) ON app.break_glass
   TO owner_cases_named_cases, owner_cases_reaches_case;
GRANT SELECT (tenant_id, team_id, membership_id, removed_at) ON app.team_member
   TO owner_cases_named_cases, owner_cases_reaches_case;
GRANT SELECT (tenant_id, id, archived_at) ON app.team
   TO owner_cases_named_cases, owner_cases_reaches_case;
GRANT SELECT (tenant_id, id, restricted) ON cases."case" TO owner_cases_reaches_case;
GRANT SELECT (tenant_id, id, client_id, restricted) ON cases."case" TO owner_cases_reached_clients;

REVOKE ALL ON FUNCTION cases.named_cases(boolean), cases.reaches_case(uuid, boolean),
  cases.reached_clients(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cases.named_cases(boolean)
   TO app_api, app_worker, owner_cases_reached_clients;
GRANT EXECUTE ON FUNCTION cases.reaches_case(uuid, boolean), cases.reached_clients(boolean)
   TO app_api, app_worker;
GRANT CREATE ON SCHEMA cases
   TO owner_cases_named_cases, owner_cases_reaches_case, owner_cases_reached_clients;
ALTER FUNCTION cases.named_cases(boolean) OWNER TO owner_cases_named_cases;
ALTER FUNCTION cases.reaches_case(uuid, boolean) OWNER TO owner_cases_reaches_case;
ALTER FUNCTION cases.reached_clients(boolean) OWNER TO owner_cases_reached_clients;
REVOKE CREATE ON SCHEMA cases
   FROM owner_cases_named_cases, owner_cases_reaches_case, owner_cases_reached_clients;

-- A case is added unrestricted, named and then restricted in one
-- transaction, so nobody can add one they could not have opened.
CREATE POLICY reach_select ON cases."case" AS RESTRICTIVE FOR SELECT
  TO app_api, app_worker, app_operator
  USING (NOT restricted OR id IN (SELECT cases.named_cases(true)));
CREATE POLICY reach_insert ON cases."case" AS RESTRICTIVE FOR INSERT
  TO app_api, app_worker, app_operator WITH CHECK (NOT restricted);
CREATE POLICY reach_update ON cases."case" AS RESTRICTIVE FOR UPDATE
  TO app_api, app_worker, app_operator
  USING (NOT restricted OR id IN (SELECT cases.named_cases(false)))
  WITH CHECK (NOT restricted OR id IN (SELECT cases.named_cases(false)));

CREATE POLICY reach_select ON cases.client AS RESTRICTIVE FOR SELECT
  TO app_api, app_worker, app_operator
  USING (id IN (SELECT cases.reached_clients(true)));
CREATE POLICY reach_update ON cases.client AS RESTRICTIVE FOR UPDATE
  TO app_api, app_worker, app_operator
  USING (id IN (SELECT cases.reached_clients(false)));

-- No app role writes a grant's row: only cases.open_break_glass() does.
CREATE POLICY reach_select ON cases.case_access AS RESTRICTIVE FOR SELECT
  TO app_api, app_worker, app_operator USING (cases.reaches_case(case_id, true));
CREATE POLICY reach_insert ON cases.case_access AS RESTRICTIVE FOR INSERT
  TO app_api, app_worker, app_operator
  WITH CHECK (kind <> 'break_glass' AND cases.reaches_case(case_id, false));
CREATE POLICY reach_update ON cases.case_access AS RESTRICTIVE FOR UPDATE
  TO app_api, app_worker, app_operator
  USING (kind <> 'break_glass' AND cases.reaches_case(case_id, false))
  WITH CHECK (kind <> 'break_glass' AND cases.reaches_case(case_id, false));
CREATE POLICY reach_delete ON cases.case_access AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_operator
  USING (kind <> 'break_glass' AND cases.reaches_case(case_id, false));

-- A service whose cases are for the people on them never leaves one open to
-- everyone, unless somebody lifted the restriction afterwards.
CREATE FUNCTION cases.check_new_case()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  PERFORM FROM cases."case" c
     JOIN cases.service s ON s.tenant_id = c.tenant_id AND s.id = c.service_id
    WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.id
      AND NOT c.restricted AND s.opens_to = 'people_on_it';
  IF FOUND THEN
    RAISE EXCEPTION 'A new case in this service must be restricted to the people on it.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NULL;
END
$function$;
CREATE CONSTRAINT TRIGGER check_new_case AFTER INSERT ON cases."case"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION cases.check_new_case();

-- A restricted case always has somebody on it: the last row is not removed,
-- so whoever hands a case over names the next person first. The lock makes
-- two removals at once take turns. A case the caller can no longer see,
-- because they have just come off it, is refused too: this could not tell.
CREATE FUNCTION cases.keep_somebody()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  is_restricted boolean;
BEGIN
  SELECT c.restricted INTO is_restricted FROM cases."case" c
    WHERE c.tenant_id = OLD.tenant_id AND c.id = OLD.case_id
      FOR UPDATE;
  IF is_restricted IS DISTINCT FROM false THEN
    PERFORM FROM cases.case_access a
      WHERE a.tenant_id = OLD.tenant_id AND a.case_id = OLD.case_id AND a.id <> OLD.id
        AND a.kind <> 'break_glass';
    IF NOT FOUND OR is_restricted IS NULL THEN
      RAISE EXCEPTION 'A restricted case needs somebody on it.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
  END IF;
  RETURN OLD;
END
$function$;
CREATE TRIGGER keep_somebody BEFORE DELETE ON cases.case_access
  FOR EACH ROW EXECUTE FUNCTION cases.keep_somebody();

-- Nothing in an erased case changes, and nothing is added to one. The
-- erasing function sets erased_at last. On the case and the client the
-- column is their own; on everything else it is their case's.
CREATE FUNCTION cases.keep_erased()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  erased boolean;
BEGIN
  IF TG_TABLE_NAME IN ('case', 'client') THEN
    erased := (pg_catalog.to_jsonb(OLD) ->> 'erased_at') IS NOT NULL;
  ELSE
    SELECT c.erased_at IS NOT NULL INTO erased FROM cases."case" c
     WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.case_id;
  END IF;
  IF erased THEN
    RAISE EXCEPTION 'An erased case never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_erased BEFORE UPDATE ON cases."case"
  FOR EACH ROW EXECUTE FUNCTION cases.keep_erased();
CREATE TRIGGER keep_erased BEFORE UPDATE ON cases.client
  FOR EACH ROW EXECUTE FUNCTION cases.keep_erased();

-- "Erased is final" (ADR 0027): once a person is erased, nothing more is
-- written about them in the time before their cases are erased too. The
-- person is read with the caller's rights: a client nobody can see yet was
-- checked by its own trigger as it was added.
CREATE FUNCTION cases.refuse_erased_person()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  written CONSTANT jsonb := pg_catalog.to_jsonb(NEW);
  person uuid;
BEGIN
  IF current_user = 'owner_cases_erase' THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'client' THEN
    person := (written ->> 'person_id')::uuid;
  ELSIF TG_TABLE_NAME = 'case' THEN
    SELECT p.person_id INTO person FROM cases.client p
     WHERE p.tenant_id = NEW.tenant_id AND p.id = (written ->> 'client_id')::uuid;
  ELSE
    SELECT p.person_id INTO person FROM cases."case" c
      JOIN cases.client p ON p.tenant_id = c.tenant_id AND p.id = c.client_id
     WHERE c.tenant_id = NEW.tenant_id AND c.id = (written ->> 'case_id')::uuid;
  END IF;
  IF person IS NOT NULL AND party.is_erased(NEW.tenant_id, person) THEN
    RAISE EXCEPTION 'An erased person''s data never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id ON cases.client
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
CREATE TRIGGER refuse_erased_person
  BEFORE INSERT OR UPDATE OF given_name, family_name, known_as, pronouns, born_on, email, phone,
    address, language, contact_advice, emergency_contact ON cases.client
  FOR EACH ROW EXECUTE FUNCTION cases.refuse_erased_person();
CREATE TRIGGER refuse_erased_person
  BEFORE INSERT OR UPDATE OF referral_reason, referrer, referrer_contact, end_summary ON cases."case"
  FOR EACH ROW EXECUTE FUNCTION cases.refuse_erased_person();

-- ------------------------------------------------------- what is on the case

-- Each step a case took and each change to who works on it, which the
-- figures and the case's own history are read from. Never changed.
CREATE TABLE cases.case_event (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('state', 'assigned', 'unassigned', 'service')),
  from_state text CHECK (from_state IN ('referred', 'waiting', 'open', 'closed', 'declined')),
  to_state text CHECK (to_state IN ('referred', 'waiting', 'open', 'closed', 'declined')),
  service_id uuid NOT NULL,
  membership_id uuid,
  team_id uuid,
  -- The day it took effect, which may be before it was written down.
  happened_on date NOT NULL,
  -- Which came first of two on one day, or in one transaction.
  step bigint NOT NULL GENERATED ALWAYS AS IDENTITY,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Nobody, where erasing the person ended the case.
  created_by uuid,
  CONSTRAINT case_event_state CHECK ((kind IN ('state', 'service')) = (to_state IS NOT NULL)),
  CONSTRAINT case_event_who CHECK (
    (kind IN ('assigned', 'unassigned')) = (num_nonnulls(membership_id, team_id) = 1)),
  FOREIGN KEY (tenant_id, service_id) REFERENCES cases.service (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, team_id) REFERENCES app.team (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, case_id) REFERENCES cases."case" (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX case_event_case ON cases.case_event (tenant_id, case_id, happened_on, step);
SELECT app.enable_tenant_rls('cases.case_event');
CREATE TRIGGER set_created_at BEFORE INSERT ON cases.case_event
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
SELECT app.deny_command('cases.case_event', 'DELETE');
SELECT app.deny_command('cases.case_event', 'UPDATE');
SELECT app.enable_reach_rls('cases.case_event', 'cases.reaches_case(uuid, boolean)', 'case_id');
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON cases.case_event
  FOR EACH ROW EXECUTE FUNCTION cases.keep_erased();

-- An assessment filled in for a case. A finished one never changes.
CREATE TABLE cases.assessment (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  version_id uuid NOT NULL,
  answers jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(answers) = 'object'
    AND octet_length(answers::text) <= 262144),
  done_on date NOT NULL,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  FOREIGN KEY (tenant_id, version_id) REFERENCES cases.assessment_version (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, case_id) REFERENCES cases."case" (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX assessment_case ON cases.assessment (tenant_id, case_id, done_on);
SELECT app.enable_tenant_rls('cases.assessment');
CREATE TRIGGER set_created_at BEFORE INSERT ON cases.assessment
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON cases.assessment
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('cases.assessment', 'DELETE');
SELECT app.enable_reach_rls('cases.assessment', 'cases.reaches_case(uuid, boolean)', 'case_id');
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON cases.assessment
  FOR EACH ROW EXECUTE FUNCTION cases.keep_erased();
CREATE TRIGGER refuse_erased_person BEFORE INSERT OR UPDATE OF answers ON cases.assessment
  FOR EACH ROW EXECUTE FUNCTION cases.refuse_erased_person();

CREATE FUNCTION cases.keep_finished()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  -- Only erasing it empties the answers of a finished one.
  IF OLD.finished_at IS NOT NULL AND current_user <> 'owner_cases_erase' THEN
    RAISE EXCEPTION 'A finished assessment never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF OLD.finished_at IS NULL AND NEW.finished_at IS NOT NULL THEN
    NEW.finished_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_finished BEFORE UPDATE ON cases.assessment
  FOR EACH ROW EXECUTE FUNCTION cases.keep_finished();

-- The plan: what the person wants to change, and who does what about it.
CREATE TABLE cases.goal (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200
    AND title !~ '[[:cntrl:]]' AND title = btrim(title)),
  detail text NOT NULL DEFAULT '' CHECK (char_length(detail) BETWEEN 0 AND 2000
    AND detail !~ '[\u0001-\u0009\u000b-\u001f\u007f]' AND detail = btrim(detail, E' \n')),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'met', 'partly_met', 'not_met', 'dropped')),
  due_on date,
  ended_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, case_id, id),
  CONSTRAINT goal_ended CHECK ((state = 'active') = (ended_on IS NULL)),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, case_id) REFERENCES cases."case" (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX goal_case ON cases.goal (tenant_id, case_id);
SELECT app.enable_tenant_rls('cases.goal');
CREATE TRIGGER set_created_at BEFORE INSERT ON cases.goal
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON cases.goal
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('cases.goal', 'DELETE');
SELECT app.enable_reach_rls('cases.goal', 'cases.reaches_case(uuid, boolean)', 'case_id');
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON cases.goal
  FOR EACH ROW EXECUTE FUNCTION cases.keep_erased();
CREATE TRIGGER refuse_erased_person BEFORE INSERT OR UPDATE OF title, detail ON cases.goal
  FOR EACH ROW EXECUTE FUNCTION cases.refuse_erased_person();

CREATE TABLE cases.action (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  goal_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200
    AND title !~ '[[:cntrl:]]' AND title = btrim(title)),
  -- A member of staff, the person themselves, or somebody else by name.
  done_by text NOT NULL CHECK (done_by IN ('staff', 'client', 'other')),
  membership_id uuid,
  other_name text NOT NULL DEFAULT '' CHECK (char_length(other_name) BETWEEN 0 AND 100
    AND other_name !~ '[[:cntrl:]]' AND other_name = btrim(other_name)),
  due_on date,
  done_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  CONSTRAINT action_who CHECK (
    (done_by = 'staff') = (membership_id IS NOT NULL)
    AND (done_by = 'other') = (other_name <> '')),
  FOREIGN KEY (tenant_id, case_id, goal_id) REFERENCES cases.goal (tenant_id, case_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, case_id) REFERENCES cases."case" (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX action_goal ON cases.action (tenant_id, case_id, goal_id);
CREATE INDEX action_due ON cases.action (tenant_id, membership_id, due_on)
  WHERE done_on IS NULL AND membership_id IS NOT NULL;
SELECT app.enable_tenant_rls('cases.action');
CREATE TRIGGER set_created_at BEFORE INSERT ON cases.action
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON cases.action
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('cases.action', 'DELETE');
SELECT app.enable_reach_rls('cases.action', 'cases.reaches_case(uuid, boolean)', 'case_id');
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON cases.action
  FOR EACH ROW EXECUTE FUNCTION cases.keep_erased();
CREATE TRIGGER refuse_erased_person BEFORE INSERT OR UPDATE OF title, other_name ON cases.action
  FOR EACH ROW EXECUTE FUNCTION cases.refuse_erased_person();

-- What was said and done, and when. Never edited: a correction is another
-- row that names the one it corrects.
CREATE TABLE cases.contact (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_]{0,39}$'),
  happened_at timestamptz NOT NULL,
  minutes smallint CHECK (minutes BETWEEN 1 AND 1440),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 20000
    AND body !~ '[\u0001-\u0009\u000b-\u001f\u007f]' AND body = btrim(body, E' \n')),
  -- Whether it counts as being in touch with the person, or is a note.
  with_client boolean NOT NULL,
  names_others boolean NOT NULL DEFAULT false,
  corrects_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, case_id, id),
  CONSTRAINT contact_corrects_other CHECK (corrects_id <> id),
  FOREIGN KEY (tenant_id, case_id, corrects_id) REFERENCES cases.contact (tenant_id, case_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, case_id) REFERENCES cases."case" (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX contact_case ON cases.contact (tenant_id, case_id, happened_at DESC, id DESC);
CREATE INDEX contact_corrects ON cases.contact (tenant_id, corrects_id) WHERE corrects_id IS NOT NULL;
SELECT app.enable_tenant_rls('cases.contact');
CREATE TRIGGER set_created_at BEFORE INSERT ON cases.contact
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
SELECT app.deny_command('cases.contact', 'DELETE');
SELECT app.deny_command('cases.contact', 'UPDATE');
SELECT app.enable_reach_rls('cases.contact', 'cases.reaches_case(uuid, boolean)', 'case_id');
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON cases.contact
  FOR EACH ROW EXECUTE FUNCTION cases.keep_erased();
CREATE TRIGGER refuse_erased_person BEFORE INSERT OR UPDATE OF body ON cases.contact
  FOR EACH ROW EXECUTE FUNCTION cases.refuse_erased_person();

CREATE FUNCTION cases.set_last_contact()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  UPDATE cases."case" c SET last_contact_at = NEW.happened_at
   WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.case_id
     AND (c.last_contact_at IS NULL OR c.last_contact_at < NEW.happened_at);
  RETURN NULL;
END
$function$;
CREATE TRIGGER set_last_contact AFTER INSERT ON cases.contact
  FOR EACH ROW WHEN (NEW.with_client) EXECUTE FUNCTION cases.set_last_contact();

CREATE TABLE cases.appointment (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_]{0,39}$'),
  starts_at timestamptz NOT NULL,
  minutes smallint NOT NULL DEFAULT 60 CHECK (minutes BETWEEN 5 AND 1440),
  place text NOT NULL DEFAULT '' CHECK (char_length(place) BETWEEN 0 AND 200
    AND place !~ '[[:cntrl:]]' AND place = btrim(place)),
  membership_id uuid NOT NULL,
  note text NOT NULL DEFAULT '' CHECK (char_length(note) BETWEEN 0 AND 2000
    AND note !~ '[\u0001-\u0009\u000b-\u001f\u007f]' AND note = btrim(note, E' \n')),
  state text NOT NULL DEFAULT 'booked' CHECK (state IN ('booked', 'attended', 'missed', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, case_id) REFERENCES cases."case" (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX appointment_case ON cases.appointment (tenant_id, case_id, starts_at);
CREATE INDEX appointment_member ON cases.appointment (tenant_id, membership_id, starts_at);
SELECT app.enable_tenant_rls('cases.appointment');
CREATE TRIGGER set_created_at BEFORE INSERT ON cases.appointment
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON cases.appointment
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('cases.appointment', 'DELETE');
SELECT app.enable_reach_rls('cases.appointment', 'cases.reaches_case(uuid, boolean)', 'case_id');
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON cases.appointment
  FOR EACH ROW EXECUTE FUNCTION cases.keep_erased();
CREATE TRIGGER refuse_erased_person BEFORE INSERT OR UPDATE OF place, note ON cases.appointment
  FOR EACH ROW EXECUTE FUNCTION cases.refuse_erased_person();

CREATE FUNCTION cases.link_file()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM app.link_file(NEW.file_id);
  ELSE
    PERFORM app.release_file(OLD.file_id);
  END IF;
  RETURN NULL;
END
$function$;

CREATE TABLE cases.document (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  file_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200
    AND title !~ '[[:cntrl:]]' AND title = btrim(title)),
  kind text NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_]{0,39}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, file_id),
  FOREIGN KEY (tenant_id, file_id) REFERENCES app.file (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, case_id) REFERENCES cases."case" (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX document_case ON cases.document (tenant_id, case_id, created_at);
SELECT app.enable_tenant_rls('cases.document');
CREATE TRIGGER set_created_at BEFORE INSERT ON cases.document
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
SELECT app.deny_command('cases.document', 'UPDATE');
SELECT app.enable_reach_rls('cases.document', 'cases.reaches_case(uuid, boolean)', 'case_id');
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON cases.document
  FOR EACH ROW EXECUTE FUNCTION cases.keep_erased();
CREATE TRIGGER refuse_erased_person BEFORE INSERT OR UPDATE OF title ON cases.document
  FOR EACH ROW EXECUTE FUNCTION cases.refuse_erased_person();
CREATE TRIGGER link_file AFTER INSERT OR DELETE ON cases.document
  FOR EACH ROW EXECUTE FUNCTION cases.link_file();

-- A risk or a safeguarding concern, shown at the top of the case until
-- somebody ends it and says why.
CREATE TABLE cases.flag (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_]{0,39}$'),
  level text NOT NULL CHECK (level IN ('note', 'caution', 'serious')),
  detail text NOT NULL CHECK (char_length(detail) BETWEEN 1 AND 2000
    AND detail !~ '[\u0001-\u0009\u000b-\u001f\u007f]' AND detail = btrim(detail, E' \n')),
  review_on date,
  ended_on date,
  ended_by uuid,
  end_note text NOT NULL DEFAULT '' CHECK (char_length(end_note) BETWEEN 0 AND 1000
    AND end_note !~ '[\u0001-\u0009\u000b-\u001f\u007f]' AND end_note = btrim(end_note, E' \n')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT flag_ended CHECK (
    (ended_on IS NULL) = (ended_by IS NULL) AND (ended_on IS NULL OR end_note <> '')),
  FOREIGN KEY (tenant_id, ended_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, case_id) REFERENCES cases."case" (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX flag_case ON cases.flag (tenant_id, case_id) WHERE ended_on IS NULL;
SELECT app.enable_tenant_rls('cases.flag');
CREATE TRIGGER set_created_at BEFORE INSERT ON cases.flag
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON cases.flag
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('cases.flag', 'DELETE');
SELECT app.enable_reach_rls('cases.flag', 'cases.reaches_case(uuid, boolean)', 'case_id');
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON cases.flag
  FOR EACH ROW EXECUTE FUNCTION cases.keep_erased();
CREATE TRIGGER refuse_erased_person BEFORE INSERT OR UPDATE OF kind, level, detail, end_note ON cases.flag
  FOR EACH ROW EXECUTE FUNCTION cases.refuse_erased_person();

-- What changed for the person, against the outcomes of an Impact framework.
-- `name` is the outcome's wording on the day, since the framework may change.
CREATE TABLE cases.outcome (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  framework_id uuid NOT NULL,
  outcome_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200
    AND name !~ '[[:cntrl:]]' AND name = btrim(name)),
  result text NOT NULL CHECK (result IN ('reached', 'partly', 'not_reached')),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) BETWEEN 0 AND 1000
    AND note !~ '[\u0001-\u0009\u000b-\u001f\u007f]' AND note = btrim(note, E' \n')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, case_id, outcome_id),
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, case_id) REFERENCES cases."case" (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX outcome_of ON cases.outcome (tenant_id, outcome_id);
SELECT app.enable_tenant_rls('cases.outcome');
CREATE TRIGGER set_created_at BEFORE INSERT ON cases.outcome
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON cases.outcome
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.enable_reach_rls('cases.outcome', 'cases.reaches_case(uuid, boolean)', 'case_id');
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON cases.outcome
  FOR EACH ROW EXECUTE FUNCTION cases.keep_erased();
CREATE TRIGGER refuse_erased_person BEFORE INSERT OR UPDATE OF name, result, note ON cases.outcome
  FOR EACH ROW EXECUTE FUNCTION cases.refuse_erased_person();

-- A copy of a case the person asked for, waiting for someone on the case to
-- read it and release it, or withhold it with a reason. The member dealing
-- with the request never sees that there is one (ADR 0081). One still
-- waiting when the person is erased is 'erased': nothing is left to copy.
CREATE TABLE cases.copy_request (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  due_on date NOT NULL,
  state text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'released', 'withheld', 'erased')),
  exemption text CHECK (exemption IN (
    'serious_harm', 'about_others', 'crime', 'legal_advice', 'other')),
  decided_at timestamptz,
  decided_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT copy_request_decided CHECK (
    (state IN ('waiting', 'erased')) = (decided_by IS NULL) AND (decided_by IS NULL) = (decided_at IS NULL)
    AND (state = 'withheld') = (exemption IS NOT NULL)),
  FOREIGN KEY (tenant_id, decided_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, case_id) REFERENCES cases."case" (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX copy_request_waiting ON cases.copy_request (tenant_id, case_id)
  WHERE state = 'waiting';
SELECT app.enable_tenant_rls('cases.copy_request');
CREATE TRIGGER set_created_at BEFORE INSERT ON cases.copy_request
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON cases.copy_request
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('cases.copy_request', 'INSERT');
SELECT app.deny_command('cases.copy_request', 'DELETE');
SELECT app.enable_reach_rls('cases.copy_request', 'cases.reaches_case(uuid, boolean)', 'case_id');
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON cases.copy_request
  FOR EACH ROW EXECUTE FUNCTION cases.keep_erased();

-- --------------------------------------------------- what the server may do

GRANT SELECT, INSERT (tenant_id, lists, updated_by), UPDATE (lists, updated_by)
   ON cases.setting TO app_api;
GRANT SELECT,
      INSERT (tenant_id, name, description, opens_to, intake_team_id, wait_days, contact_days,
              review_days, keep_months, framework_id, form_id, form_fields, position, created_by,
              updated_by),
      UPDATE (name, description, opens_to, intake_team_id, wait_days, contact_days, review_days,
              keep_months, framework_id, form_id, form_fields, position, archived_at, updated_by)
   ON cases.service TO app_api;
GRANT SELECT, INSERT (tenant_id, name, purpose, created_by, updated_by),
      UPDATE (name, purpose, archived_at, updated_by)
   ON cases.assessment_form TO app_api;
GRANT SELECT, INSERT (tenant_id, form_id, version, definition, updated_by),
      UPDATE (definition, published_at, updated_by)
   ON cases.assessment_version TO app_api;
GRANT SELECT,
      INSERT (tenant_id, id, given_name, family_name, known_as, pronouns, born_on, email, phone,
              address, language, contact_advice, emergency_contact, person_id, created_by,
              updated_by),
      UPDATE (given_name, family_name, known_as, pronouns, born_on, email, phone, address, language,
              contact_advice, emergency_contact, person_id, merged_from, updated_by)
   ON cases.client TO app_api;
GRANT SELECT,
      INSERT (tenant_id, id, reference, client_id, service_id, state, priority, referral_reason,
              referral_source, referred_on, referrer, referrer_contact, referrer_organisation_id,
              form_response_id, opened_on, review_on, created_by, updated_by),
      UPDATE (service_id, state, restricted, restriction_reason, priority, referral_reason, referral_source,
              referred_on, referrer, referrer_contact, referrer_organisation_id, opened_on,
              closed_on, end_reason, end_summary, review_on, last_contact_at, updated_by)
   ON cases."case" TO app_api;
GRANT SELECT, INSERT (tenant_id, form_response_id) ON cases.taken_response TO app_api;
GRANT SELECT, DELETE, INSERT (tenant_id, case_id, kind, membership_id, team_id, created_by),
      UPDATE (kind)
   ON cases.case_access TO app_api;
GRANT SELECT,
      INSERT (tenant_id, case_id, kind, from_state, to_state, service_id, membership_id, team_id,
              happened_on, created_by)
   ON cases.case_event TO app_api;
GRANT SELECT,
      INSERT (tenant_id, case_id, version_id, answers, done_on, created_by, updated_by),
      UPDATE (answers, done_on, finished_at, updated_by)
   ON cases.assessment TO app_api;
GRANT SELECT,
      INSERT (tenant_id, case_id, title, detail, due_on, created_by, updated_by),
      UPDATE (title, detail, state, due_on, ended_on, updated_by)
   ON cases.goal TO app_api;
GRANT SELECT,
      INSERT (tenant_id, case_id, goal_id, title, done_by, membership_id, other_name, due_on,
              created_by, updated_by),
      UPDATE (title, done_by, membership_id, other_name, due_on, done_on, updated_by)
   ON cases.action TO app_api;
GRANT SELECT,
      INSERT (tenant_id, case_id, kind, happened_at, minutes, body, with_client, names_others,
              corrects_id, created_by)
   ON cases.contact TO app_api;
GRANT SELECT,
      INSERT (tenant_id, case_id, kind, starts_at, minutes, place, membership_id, note, created_by,
              updated_by),
      UPDATE (kind, starts_at, minutes, place, membership_id, note, state, updated_by)
   ON cases.appointment TO app_api;
GRANT SELECT, DELETE, INSERT (tenant_id, case_id, file_id, title, kind, created_by)
   ON cases.document TO app_api;
GRANT SELECT,
      INSERT (tenant_id, case_id, kind, level, detail, review_on, created_by),
      UPDATE (kind, level, detail, review_on, ended_on, ended_by, end_note)
   ON cases.flag TO app_api;
GRANT SELECT, DELETE,
      INSERT (tenant_id, case_id, framework_id, outcome_id, name, result, note, updated_by),
      UPDATE (name, result, note, updated_by)
   ON cases.outcome TO app_api;
GRANT SELECT, UPDATE (state, exemption, decided_at, decided_by) ON cases.copy_request TO app_api;

-- ------------------------------------------------------ approved functions
--
-- Each acts where row-level security hides the case from the caller, does
-- one thing, and gives back no more than ids or counts.

-- Open one restricted case in an emergency. Returns null, having written
-- nothing, for a case that is missing or not restricted.
CREATE FUNCTION cases.open_break_glass(
    case_id uuid, grant_id uuid, request_id uuid, reason_code text, reason_text_ciphertext bytea)
  RETURNS uuid
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
#variable_conflict use_variable
DECLARE
  this_tenant CONSTANT uuid := app.current_tenant_id();
  member CONSTANT uuid := app.current_membership_id();
  subject uuid;
  named uuid[];
BEGIN
  SELECT p.person_id INTO subject
    FROM cases."case" c
    JOIN cases.client p ON p.tenant_id = c.tenant_id AND p.id = c.client_id
   WHERE c.tenant_id = this_tenant AND c.id = case_id AND c.restricted AND c.erased_at IS NULL;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(array_agg(a.membership_id), '{}') INTO named
    FROM cases.case_access a
   WHERE a.tenant_id = this_tenant AND a.case_id = open_break_glass.case_id
     AND a.kind <> 'break_glass' AND a.membership_id IS NOT NULL;
  PERFORM app.open_break_glass(grant_id, 'cases.case', case_id, request_id, reason_code,
                               reason_text_ciphertext, subject, named);
  INSERT INTO cases.case_access (tenant_id, case_id, kind, membership_id, break_glass_id, created_by)
  VALUES (this_tenant, case_id, 'break_glass', member, grant_id, member);
  RETURN grant_id;
END
$function$;

GRANT USAGE ON SCHEMA app, cases TO owner_cases_open_break_glass;
GRANT EXECUTE ON FUNCTION app.current_tenant_id(), app.current_membership_id()
   TO owner_cases_open_break_glass;
GRANT SELECT (tenant_id, id, client_id, restricted, erased_at) ON cases."case"
   TO owner_cases_open_break_glass;
GRANT SELECT (tenant_id, id, person_id) ON cases.client TO owner_cases_open_break_glass;
GRANT SELECT (tenant_id, case_id, kind, membership_id),
      INSERT (tenant_id, case_id, kind, membership_id, break_glass_id, created_by)
   ON cases.case_access TO owner_cases_open_break_glass;
-- app.open_break_glass()'s owner grants its right (ADR 0023).
SET LOCAL ROLE owner_app_open_break_glass;
GRANT EXECUTE ON FUNCTION app.open_break_glass(uuid, text, uuid, uuid, text, bytea, uuid, uuid[])
   TO owner_cases_open_break_glass;
RESET ROLE;
REVOKE ALL ON FUNCTION cases.open_break_glass(uuid, uuid, uuid, text, bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cases.open_break_glass(uuid, uuid, uuid, text, bytea) TO app_api;
GRANT CREATE ON SCHEMA cases TO owner_cases_open_break_glass;
ALTER FUNCTION cases.open_break_glass(uuid, uuid, uuid, text, bytea)
  OWNER TO owner_cases_open_break_glass;
REVOKE CREATE ON SCHEMA cases FROM owner_cases_open_break_glass;

-- The restricted cases a safeguarding lead is asking about in an emergency,
-- by reference, or by a whole name and perhaps a date of birth. It says that
-- a case exists and which service has it, and nothing more, to the one role
-- that could open it anyway. The caller records each one in the audit log.
CREATE FUNCTION cases.look_up(wanted_reference text, wanted_name text, wanted_born_on date)
  RETURNS TABLE (case_id uuid, reference text, service text, state text)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT c.id, c.reference, s.name, c.state
    FROM cases."case" c
    JOIN cases.client p ON p.tenant_id = c.tenant_id AND p.id = c.client_id
    JOIN cases.service s ON s.tenant_id = c.tenant_id AND s.id = c.service_id
   WHERE c.tenant_id = app.current_tenant_id() AND c.restricted AND c.erased_at IS NULL
     AND EXISTS (
           SELECT FROM app.membership m
            WHERE m.tenant_id = c.tenant_id AND m.id = app.current_membership_id()
              AND m.status = 'active' AND 'safeguarding_lead' = ANY (m.roles))
     AND (c.reference = pg_catalog.upper(wanted_reference)
          OR (wanted_reference IS NULL
              -- With nothing they like to be called, a family name alone finds nobody.
              AND pg_catalog.lower(wanted_name) IN (
                    pg_catalog.lower(pg_catalog.btrim(p.given_name || ' ' || p.family_name)),
                    pg_catalog.lower(pg_catalog.btrim(
                      COALESCE(NULLIF(p.known_as, ''), p.given_name) || ' ' || p.family_name)))
              AND (wanted_born_on IS NULL OR p.born_on IS NULL OR p.born_on = wanted_born_on)))
   ORDER BY c.reference
   LIMIT 20;
END;

GRANT USAGE ON SCHEMA app, cases TO owner_cases_look_up;
GRANT EXECUTE ON FUNCTION app.current_tenant_id(), app.current_membership_id()
   TO owner_cases_look_up;
GRANT SELECT (tenant_id, id, reference, client_id, service_id, state, restricted, erased_at)
   ON cases."case" TO owner_cases_look_up;
GRANT SELECT (tenant_id, id, given_name, family_name, known_as, born_on) ON cases.client
   TO owner_cases_look_up;
GRANT SELECT (tenant_id, id, name) ON cases.service TO owner_cases_look_up;
GRANT SELECT (tenant_id, id, status, roles) ON app.membership TO owner_cases_look_up;
REVOKE ALL ON FUNCTION cases.look_up(text, text, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cases.look_up(text, text, date) TO app_api;
GRANT CREATE ON SCHEMA cases TO owner_cases_look_up;
ALTER FUNCTION cases.look_up(text, text, date) OWNER TO owner_cases_look_up;
REVOKE CREATE ON SCHEMA cases FROM owner_cases_look_up;

-- The restricted cases that nobody can open: no active member who may read
-- cases is named on them, and no team in use with one. `able` is every
-- member whose role lets them read cases, which only the server can work out
-- (migration 0199). For a member who may review emergency access, and for
-- the daily scan, which has no member.
CREATE FUNCTION cases.unreached_cases(able uuid[])
  RETURNS TABLE (case_id uuid, reference text)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT c.id, c.reference
    FROM cases."case" c
   WHERE c.tenant_id = app.current_tenant_id() AND c.restricted AND c.erased_at IS NULL
     AND (app.current_membership_id() IS NULL OR EXISTS (
           SELECT FROM app.membership m
            WHERE m.tenant_id = c.tenant_id AND m.id = app.current_membership_id()
              AND m.roles && ARRAY['tenant_admin', 'safeguarding_lead']))
     AND NOT EXISTS (
           SELECT FROM cases.case_access a
             LEFT JOIN app.team t ON t.tenant_id = a.tenant_id AND t.id = a.team_id
             LEFT JOIN app.team_member tm ON tm.tenant_id = a.tenant_id AND tm.team_id = a.team_id
                  AND tm.removed_at IS NULL AND t.archived_at IS NULL
             JOIN app.membership m ON m.tenant_id = a.tenant_id
                  AND m.id = COALESCE(a.membership_id, tm.membership_id)
                  AND m.status = 'active' AND m.id = ANY (able)
            WHERE a.tenant_id = c.tenant_id AND a.case_id = c.id AND a.kind <> 'break_glass')
   ORDER BY c.reference
   LIMIT 500;
END;

GRANT USAGE ON SCHEMA app, cases TO owner_cases_unreached_cases;
GRANT EXECUTE ON FUNCTION app.current_tenant_id(), app.current_membership_id()
   TO owner_cases_unreached_cases;
GRANT SELECT (tenant_id, id, reference, restricted, erased_at) ON cases."case"
   TO owner_cases_unreached_cases;
GRANT SELECT (tenant_id, case_id, kind, membership_id, team_id) ON cases.case_access
   TO owner_cases_unreached_cases;
GRANT SELECT (tenant_id, id, status, roles) ON app.membership TO owner_cases_unreached_cases;
GRANT SELECT (tenant_id, id, archived_at) ON app.team TO owner_cases_unreached_cases;
GRANT SELECT (tenant_id, team_id, membership_id, removed_at) ON app.team_member
   TO owner_cases_unreached_cases;
REVOKE ALL ON FUNCTION cases.unreached_cases(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cases.unreached_cases(uuid[]) TO app_api, app_worker;
GRANT CREATE ON SCHEMA cases TO owner_cases_unreached_cases;
ALTER FUNCTION cases.unreached_cases(uuid[]) OWNER TO owner_cases_unreached_cases;
REVOKE CREATE ON SCHEMA cases FROM owner_cases_unreached_cases;

-- Give a case that nobody can open to one active member, by a member who may
-- review emergency access and never to themselves. The one it goes to has
-- to be `able` to read cases, as above. True when it was done.
-- Every reviewer and the member named are told.
CREATE FUNCTION cases.hand_on_case(
    case_id uuid, to_membership uuid, able uuid[], request_id uuid)
  RETURNS boolean
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
#variable_conflict use_variable
DECLARE
  this_tenant CONSTANT uuid := app.current_tenant_id();
  member CONSTANT uuid := app.current_membership_id();
  review_roles CONSTANT text[] := ARRAY['tenant_admin', 'safeguarding_lead'];
BEGIN
  PERFORM FROM app.membership m
   WHERE m.tenant_id = this_tenant AND m.id = member AND m.status = 'active'
     AND m.roles && review_roles;
  IF NOT FOUND OR to_membership = member THEN
    RETURN false;
  END IF;
  PERFORM FROM app.membership m
   WHERE m.tenant_id = this_tenant AND m.id = to_membership AND m.status = 'active'
     AND m.id = ANY (able);
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  PERFORM FROM cases.unreached_cases(able) u WHERE u.case_id = hand_on_case.case_id;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  INSERT INTO cases.case_access (tenant_id, case_id, kind, membership_id, created_by)
  VALUES (this_tenant, case_id, 'named', to_membership, member);
  INSERT INTO app.audit_event (tenant_id, request_id, actor_kind, actor_id, action, entity_type,
                               entity_id, changes, reach_record_type, reach_record_id)
  VALUES (this_tenant, request_id, 'user', member, 'cases.case.handed_on', 'cases.case', case_id,
          pg_catalog.jsonb_build_object('cases.case_access.membership_id',
            pg_catalog.jsonb_build_object('after', to_membership)),
          'cases.case', case_id);
  INSERT INTO app.access_alert (tenant_id, kind, record_type, record_id, recipient_membership_id)
  SELECT this_tenant, 'handed_on', 'cases.case', case_id, m.id
    FROM app.membership m
   WHERE m.tenant_id = this_tenant AND m.status = 'active' AND m.id <> member
     AND (m.roles && review_roles OR m.id = to_membership);
  RETURN true;
END
$function$;

GRANT USAGE ON SCHEMA app, cases TO owner_cases_hand_on_case;
GRANT EXECUTE ON FUNCTION app.current_tenant_id(), app.current_membership_id()
   TO owner_cases_hand_on_case;
GRANT SELECT (tenant_id, id, status, roles) ON app.membership TO owner_cases_hand_on_case;
GRANT INSERT (tenant_id, case_id, kind, membership_id, created_by) ON cases.case_access
   TO owner_cases_hand_on_case;
GRANT SELECT (tenant_id, policy, days) ON app.retention_policy TO owner_cases_hand_on_case;
GRANT INSERT (tenant_id, request_id, actor_kind, actor_id, action, entity_type, entity_id, changes,
              reach_record_type, reach_record_id)
   ON app.audit_event TO owner_cases_hand_on_case;
GRANT INSERT (tenant_id, kind, record_type, record_id, recipient_membership_id)
   ON app.access_alert TO owner_cases_hand_on_case;
SET LOCAL ROLE owner_cases_unreached_cases;
GRANT EXECUTE ON FUNCTION cases.unreached_cases(uuid[]) TO owner_cases_hand_on_case;
RESET ROLE;
REVOKE ALL ON FUNCTION cases.hand_on_case(uuid, uuid, uuid[], uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cases.hand_on_case(uuid, uuid, uuid[], uuid) TO app_api;
GRANT CREATE ON SCHEMA cases TO owner_cases_hand_on_case;
ALTER FUNCTION cases.hand_on_case(uuid, uuid, uuid[], uuid) OWNER TO owner_cases_hand_on_case;
REVOKE CREATE ON SCHEMA cases FROM owner_cases_hand_on_case;

-- Subject access (ADR 0081): each case about a person waits for someone on
-- it to release a copy or withhold it, and they are told so. Nothing comes
-- back, so the export cannot show whether there was one. A member who is
-- the person is never told.
CREATE FUNCTION cases.hold_back_copies(subject_person uuid, due date)
  RETURNS void
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  this_tenant CONSTANT uuid := app.current_tenant_id();
BEGIN
  WITH added AS (
    INSERT INTO cases.copy_request (tenant_id, case_id, due_on)
    SELECT c.tenant_id, c.id, due
      FROM cases."case" c
      JOIN cases.client p ON p.tenant_id = c.tenant_id AND p.id = c.client_id
     WHERE c.tenant_id = this_tenant AND p.person_id = subject_person AND c.erased_at IS NULL
    ON CONFLICT (tenant_id, case_id) WHERE state = 'waiting' DO NOTHING
    RETURNING case_id
  )
  INSERT INTO app.access_alert (tenant_id, kind, record_type, record_id, recipient_membership_id)
  SELECT DISTINCT this_tenant, 'copy_wanted', 'cases.case', a.case_id, m.id
    FROM added
    JOIN cases.case_access a ON a.tenant_id = this_tenant AND a.case_id = added.case_id
         AND a.kind <> 'break_glass'
    LEFT JOIN app.team t ON t.tenant_id = a.tenant_id AND t.id = a.team_id
    LEFT JOIN app.team_member tm ON tm.tenant_id = a.tenant_id AND tm.team_id = a.team_id
         AND tm.removed_at IS NULL AND t.archived_at IS NULL
    JOIN app.membership m ON m.tenant_id = a.tenant_id AND m.status = 'active'
         AND m.id = COALESCE(a.membership_id, tm.membership_id)
   WHERE NOT EXISTS (SELECT FROM party.person p
                      WHERE p.tenant_id = this_tenant AND p.id = subject_person
                        AND p.user_id = m.user_id);
END
$function$;

GRANT USAGE ON SCHEMA app, cases, party TO owner_cases_hold_back_copies;
GRANT EXECUTE ON FUNCTION app.current_tenant_id() TO owner_cases_hold_back_copies;
GRANT SELECT (tenant_id, id, client_id, erased_at) ON cases."case" TO owner_cases_hold_back_copies;
GRANT SELECT (tenant_id, id, person_id) ON cases.client TO owner_cases_hold_back_copies;
GRANT SELECT (tenant_id, case_id, kind, membership_id, team_id) ON cases.case_access
   TO owner_cases_hold_back_copies;
GRANT SELECT (tenant_id, case_id, state), INSERT (tenant_id, case_id, due_on)
   ON cases.copy_request TO owner_cases_hold_back_copies;
GRANT SELECT (tenant_id, id, user_id, status) ON app.membership TO owner_cases_hold_back_copies;
GRANT SELECT (tenant_id, id, archived_at) ON app.team TO owner_cases_hold_back_copies;
GRANT SELECT (tenant_id, team_id, membership_id, removed_at) ON app.team_member
   TO owner_cases_hold_back_copies;
GRANT SELECT (tenant_id, id, user_id) ON party.person TO owner_cases_hold_back_copies;
GRANT INSERT (tenant_id, kind, record_type, record_id, recipient_membership_id)
   ON app.access_alert TO owner_cases_hold_back_copies;
REVOKE ALL ON FUNCTION cases.hold_back_copies(uuid, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cases.hold_back_copies(uuid, date) TO app_worker;
GRANT CREATE ON SCHEMA cases TO owner_cases_hold_back_copies;
ALTER FUNCTION cases.hold_back_copies(uuid, date) OWNER TO owner_cases_hold_back_copies;
REVOKE CREATE ON SCHEMA cases FROM owner_cases_hold_back_copies;

-- A merge in CRM, and undoing one. The count alone comes back. merged_from
-- and referrer_merged_from hold what each row named before each merge, so an
-- undo finds its own rows without the merge's record listing a client's id,
-- and takes off that merge and any before it that went with it.
CREATE FUNCTION cases.repoint_party(from_party uuid, to_party uuid, undo boolean)
  RETURNS integer
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  this_tenant CONSTANT uuid := app.current_tenant_id();
  clients integer;
  referrers integer;
BEGIN
  IF undo THEN
    UPDATE cases.client p
       SET person_id = from_party,
           merged_from = p.merged_from[1 : pg_catalog.array_position(p.merged_from, from_party) - 1]
     WHERE p.tenant_id = this_tenant AND p.person_id = to_party
       AND from_party = ANY (p.merged_from) AND p.erased_at IS NULL;
    GET DIAGNOSTICS clients = ROW_COUNT;
    UPDATE cases."case" c
       SET referrer_organisation_id = from_party,
           referrer_merged_from = c.referrer_merged_from[
             1 : pg_catalog.array_position(c.referrer_merged_from, from_party) - 1]
     WHERE c.tenant_id = this_tenant AND c.referrer_organisation_id = to_party
       AND from_party = ANY (c.referrer_merged_from) AND c.erased_at IS NULL;
  ELSE
    UPDATE cases.client p
       SET person_id = to_party, merged_from = p.merged_from || from_party
     WHERE p.tenant_id = this_tenant AND p.person_id = from_party AND p.erased_at IS NULL;
    GET DIAGNOSTICS clients = ROW_COUNT;
    UPDATE cases."case" c
       SET referrer_organisation_id = to_party,
           referrer_merged_from = c.referrer_merged_from || from_party
     WHERE c.tenant_id = this_tenant AND c.referrer_organisation_id = from_party
       AND c.erased_at IS NULL;
  END IF;
  GET DIAGNOSTICS referrers = ROW_COUNT;
  RETURN clients + referrers;
END
$function$;

GRANT USAGE ON SCHEMA app, cases, party TO owner_cases_repoint_party;
GRANT EXECUTE ON FUNCTION app.current_tenant_id() TO owner_cases_repoint_party;
SET LOCAL ROLE owner_party_is_erased;
GRANT EXECUTE ON FUNCTION party.is_erased(uuid, uuid) TO owner_cases_repoint_party;
RESET ROLE;
GRANT SELECT (tenant_id, id, person_id, merged_from, erased_at), UPDATE (person_id, merged_from)
   ON cases.client TO owner_cases_repoint_party;
GRANT SELECT (tenant_id, id, referrer_organisation_id, referrer_merged_from, erased_at),
      UPDATE (referrer_organisation_id, referrer_merged_from)
   ON cases."case" TO owner_cases_repoint_party;
REVOKE ALL ON FUNCTION cases.repoint_party(uuid, uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cases.repoint_party(uuid, uuid, boolean) TO app_api;
GRANT CREATE ON SCHEMA cases TO owner_cases_repoint_party;
ALTER FUNCTION cases.repoint_party(uuid, uuid, boolean) OWNER TO owner_cases_repoint_party;
REVOKE CREATE ON SCHEMA cases FROM owner_cases_repoint_party;

-- Erase what a case says and who it is about, keeping its dates, service,
-- state and outcomes, which the figures are made of. `what` is
-- - 'person': the clients linked to a party already erased in this tenant,
--   for the erasure job, which has no member;
-- - 'client': one client, for a member who reaches every case of theirs
--   without emergency access, or nothing is erased;
-- - 'due': the cases whose keeping time is over, at most 200 a call, for
--   the daily job. A client goes with their last case;
-- - 'ledger': a client erased before, whom a restored backup brought back,
--   in restore mode only (ADR 0027).
-- A copy somebody asked for is decided first: until then 'client' erases
-- nothing and gives back {"waiting": true}, and 'due' leaves the case for
-- another day. Erasing the person ends the wait instead.
-- A legal hold on the person a client is linked to keeps everything (ADR
-- 0070): 'client' gives back {"held": true} and 'due' leaves their cases.
-- It takes the same lock as placing a hold, so the two cannot cross. The
-- erasure job has checked already.
-- A case still being worked on ends that day, with the reason 'erased', or
-- it would count as open for ever.
-- It returns how many rows it changed by table, and the ids of the cases.
-- Each case gets its own event here, but for 'due', whose events name the
-- job and are the job's to write. An erased client goes in the ledger, by
-- id alone; one that went with a person is there as the person. A repeat
-- finds nothing left to do.
CREATE FUNCTION cases.erase(what text, target uuid, request_id uuid)
  RETURNS jsonb
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
#variable_conflict use_variable
DECLARE
  this_tenant CONSTANT uuid := app.current_tenant_id();
  member CONSTANT uuid := app.current_membership_id();
  request CONSTANT uuid := COALESCE(request_id, pg_catalog.gen_random_uuid());
  the_clients uuid[] := '{}';
  the_cases uuid[] := '{}';
  each_case uuid;
  each_person uuid;
  event_id uuid;
  today date;
  files integer;
BEGIN
  IF this_tenant IS NULL OR (what = 'client') <> (member IS NOT NULL) THEN
    RAISE EXCEPTION 'This erasure is not one the caller may make.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF what = 'person' THEN
    IF NOT party.is_erased(this_tenant, target) THEN
      RAISE EXCEPTION 'A person''s cases are erased only once the person is erased.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    SELECT COALESCE(array_agg(p.id), '{}') INTO the_clients FROM cases.client p
     WHERE p.tenant_id = this_tenant AND p.person_id = target AND p.erased_at IS NULL;
  ELSIF what = 'client' THEN
    PERFORM FROM cases."case" c
     WHERE c.tenant_id = this_tenant AND c.client_id = target
       AND NOT cases.reaches_case(c.id, false);
    IF FOUND THEN
      RETURN NULL;
    END IF;
    SELECT p.person_id INTO each_person FROM cases.client p
     WHERE p.tenant_id = this_tenant AND p.id = target;
    IF each_person IS NOT NULL THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('privacy.legal_hold:' || each_person, 0));
      PERFORM FROM privacy.legal_hold h
       WHERE h.tenant_id = this_tenant AND h.person_id = each_person AND h.lifted_at IS NULL;
      IF FOUND THEN
        RETURN '{"held": true}';
      END IF;
    END IF;
    PERFORM FROM cases."case" c
      JOIN cases.copy_request q ON q.tenant_id = c.tenant_id AND q.case_id = c.id
     WHERE c.tenant_id = this_tenant AND c.client_id = target AND c.erased_at IS NULL
       AND q.state = 'waiting';
    IF FOUND THEN
      RETURN '{"waiting": true}';
    END IF;
    the_clients := ARRAY[target];
  ELSIF what = 'ledger' THEN
    PERFORM FROM app.restore_mode m
      JOIN app.erasure_ledger l ON l.tenant_id = this_tenant AND l.subject_party_id = target
           AND l.kind = 'case_client_erased'
     WHERE m.active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'A client is erased again only in restore mode, by their ledger row.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    PERFORM FROM cases.client p WHERE p.tenant_id = this_tenant AND p.id = target;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    the_clients := ARRAY[target];
  ELSIF what = 'due' THEN
    SELECT COALESCE(array_agg(d.id), '{}') INTO the_cases FROM (
      SELECT c.id FROM cases."case" c
        JOIN cases.service s ON s.tenant_id = c.tenant_id AND s.id = c.service_id
       WHERE c.tenant_id = this_tenant AND c.erased_at IS NULL
         AND c.closed_on + pg_catalog.make_interval(months => s.keep_months) < pg_catalog.now()
         AND NOT EXISTS (SELECT FROM cases.copy_request q
                          WHERE q.tenant_id = c.tenant_id AND q.case_id = c.id
                            AND q.state = 'waiting')
         AND NOT EXISTS (SELECT FROM cases.client p
                           JOIN privacy.legal_hold h
                             ON h.tenant_id = p.tenant_id AND h.person_id = p.person_id
                          WHERE p.tenant_id = c.tenant_id AND p.id = c.client_id
                            AND h.lifted_at IS NULL)
       ORDER BY c.closed_on, c.id LIMIT 200) AS d;
    FOR each_person IN
      SELECT DISTINCT p.person_id FROM cases.client p
        JOIN cases."case" c ON c.tenant_id = p.tenant_id AND c.client_id = p.id
       WHERE p.tenant_id = this_tenant AND c.id = ANY (the_cases) AND p.person_id IS NOT NULL
       ORDER BY p.person_id
    LOOP
      PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('privacy.legal_hold:' || each_person, 0));
    END LOOP;
    -- Without whoever was put on hold while this waited for the locks.
    SELECT COALESCE(array_agg(c.id), '{}') INTO the_cases FROM cases."case" c
     WHERE c.tenant_id = this_tenant AND c.id = ANY (the_cases)
       AND NOT EXISTS (SELECT FROM cases.client p
                         JOIN privacy.legal_hold h
                           ON h.tenant_id = p.tenant_id AND h.person_id = p.person_id
                        WHERE p.tenant_id = c.tenant_id AND p.id = c.client_id
                          AND h.lifted_at IS NULL);
    SELECT COALESCE(array_agg(p.id), '{}') INTO the_clients FROM cases.client p
     WHERE p.tenant_id = this_tenant AND p.erased_at IS NULL
       AND EXISTS (SELECT FROM cases."case" c WHERE c.tenant_id = p.tenant_id
                    AND c.client_id = p.id AND c.id = ANY (the_cases))
       AND NOT EXISTS (SELECT FROM cases."case" c WHERE c.tenant_id = p.tenant_id
                        AND c.client_id = p.id AND c.erased_at IS NULL
                        AND c.id <> ALL (the_cases));
  ELSE
    RAISE EXCEPTION 'Unknown erasure.' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF what <> 'due' THEN
    SELECT COALESCE(array_agg(c.id ORDER BY c.referred_on, c.id), '{}') INTO the_cases
      FROM cases."case" c
     WHERE c.tenant_id = this_tenant AND c.client_id = ANY (the_clients) AND c.erased_at IS NULL;
  END IF;

  -- Held still, so that the step written is from the state it is in.
  PERFORM FROM cases."case" c
   WHERE c.tenant_id = this_tenant AND c.id = ANY (the_cases) ORDER BY c.id FOR UPDATE;
  SELECT (pg_catalog.now() AT TIME ZONE t.timezone)::date INTO today
    FROM app.tenant t WHERE t.id = this_tenant;
  INSERT INTO cases.case_event (tenant_id, case_id, kind, from_state, to_state, service_id,
                                happened_on, created_by)
  SELECT this_tenant, c.id, 'state', c.state,
         CASE WHEN c.state = 'open' THEN 'closed' ELSE 'declined' END, c.service_id, today, member
    FROM cases."case" c
   WHERE c.tenant_id = this_tenant AND c.id = ANY (the_cases) AND c.closed_on IS NULL;
  UPDATE cases.copy_request q SET state = 'erased'
   WHERE q.tenant_id = this_tenant AND q.case_id = ANY (the_cases) AND q.state = 'waiting';

  UPDATE cases.contact x SET body = 'erased', names_others = false
   WHERE x.tenant_id = this_tenant AND x.case_id = ANY (the_cases);
  UPDATE cases.assessment x SET answers = '{}'
   WHERE x.tenant_id = this_tenant AND x.case_id = ANY (the_cases);
  UPDATE cases.goal x SET title = 'erased', detail = ''
   WHERE x.tenant_id = this_tenant AND x.case_id = ANY (the_cases);
  UPDATE cases.action x
     SET title = 'erased', other_name = CASE WHEN x.done_by = 'other' THEN 'erased' ELSE '' END
   WHERE x.tenant_id = this_tenant AND x.case_id = ANY (the_cases);
  UPDATE cases.appointment x SET place = '', note = ''
   WHERE x.tenant_id = this_tenant AND x.case_id = ANY (the_cases);
  UPDATE cases.flag x
     SET detail = 'erased', end_note = CASE WHEN x.ended_on IS NULL THEN '' ELSE 'erased' END
   WHERE x.tenant_id = this_tenant AND x.case_id = ANY (the_cases);
  UPDATE cases.outcome x SET note = ''
   WHERE x.tenant_id = this_tenant AND x.case_id = ANY (the_cases);
  UPDATE app.file f SET erased_at = pg_catalog.now()
    FROM cases.document x
   WHERE x.tenant_id = this_tenant AND x.case_id = ANY (the_cases)
     AND f.tenant_id = this_tenant AND f.id = x.file_id AND f.erased_at IS NULL;
  GET DIAGNOSTICS files = ROW_COUNT;
  UPDATE cases.document x SET title = 'erased'
   WHERE x.tenant_id = this_tenant AND x.case_id = ANY (the_cases);
  UPDATE cases."case" c
     SET referral_reason = 'erased', referrer = '', referrer_contact = '', referrer_organisation_id = NULL,
         referrer_merged_from = '{}', form_response_id = NULL, end_summary = '',
         state = CASE WHEN c.closed_on IS NOT NULL THEN c.state
                      WHEN c.state = 'open' THEN 'closed' ELSE 'declined' END,
         closed_on = COALESCE(c.closed_on, today), end_reason = COALESCE(c.end_reason, 'erased'),
         erased_at = pg_catalog.now()
   WHERE c.tenant_id = this_tenant AND c.id = ANY (the_cases);
  -- The link to a person who is still here goes; to an erased one, it is all that is left.
  UPDATE cases.client p SET person_id = NULL, merged_from = '{}'
   WHERE what <> 'person' AND p.tenant_id = this_tenant AND p.id = ANY (the_clients)
     AND p.erased_at IS NULL;
  UPDATE cases.client p
     SET given_name = 'erased', family_name = '', known_as = '', pronouns = '', born_on = NULL,
         email = '', phone = '', address = '', language = '', contact_advice = '',
         emergency_contact = '', merged_from = '{}', erased_at = pg_catalog.now()
   WHERE p.tenant_id = this_tenant AND p.id = ANY (the_clients) AND p.erased_at IS NULL;

  IF what <> 'due' THEN
    FOREACH each_case IN ARRAY the_cases LOOP
      event_id := pg_catalog.gen_random_uuid();
      INSERT INTO app.audit_event (tenant_id, id, request_id, actor_kind, actor_id, action,
                                   entity_type, entity_id, changes, reach_record_type,
                                   reach_record_id)
      VALUES (this_tenant, event_id, request, CASE WHEN member IS NULL THEN 'system' ELSE 'user' END,
              member, 'cases.case.erased', 'cases.case', each_case, '{}', 'cases.case', each_case);
    END LOOP;
  END IF;
  IF what = 'client' AND event_id IS NOT NULL THEN
    INSERT INTO app.erasure_ledger (tenant_id, subject_party_id, kind, audit_event_id)
    VALUES (this_tenant, target, 'case_client_erased', event_id)
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN pg_catalog.jsonb_build_object(
    'clients', pg_catalog.cardinality(the_clients), 'files', files,
    'cases', pg_catalog.to_jsonb(the_cases));
END
$function$;

GRANT USAGE ON SCHEMA app, cases, party, privacy TO owner_cases_erase;
GRANT SELECT (tenant_id, person_id, lifted_at) ON privacy.legal_hold TO owner_cases_erase;
GRANT EXECUTE ON FUNCTION app.current_tenant_id(), app.current_membership_id()
   TO owner_cases_erase;
SET LOCAL ROLE owner_party_is_erased;
GRANT EXECUTE ON FUNCTION party.is_erased(uuid, uuid) TO owner_cases_erase;
RESET ROLE;
SET LOCAL ROLE owner_cases_reaches_case;
GRANT EXECUTE ON FUNCTION cases.reaches_case(uuid, boolean) TO owner_cases_erase;
RESET ROLE;
GRANT SELECT (tenant_id, id, keep_months) ON cases.service TO owner_cases_erase;
GRANT SELECT (tenant_id, id, person_id, erased_at),
      UPDATE (given_name, family_name, known_as, pronouns, born_on, email, phone, address, language,
              contact_advice, emergency_contact, merged_from, person_id, erased_at)
   ON cases.client TO owner_cases_erase;
GRANT SELECT (tenant_id, id, client_id, service_id, state, referred_on, closed_on, end_reason, erased_at),
      UPDATE (referral_reason, referrer, referrer_contact, referrer_organisation_id, referrer_merged_from,
              form_response_id, end_summary, state, closed_on, end_reason, erased_at)
   ON cases."case" TO owner_cases_erase;
GRANT INSERT (tenant_id, case_id, kind, from_state, to_state, service_id, happened_on, created_by)
   ON cases.case_event TO owner_cases_erase;
GRANT SELECT (tenant_id, case_id, state), UPDATE (state) ON cases.copy_request TO owner_cases_erase;
GRANT SELECT (id, timezone) ON app.tenant TO owner_cases_erase;
GRANT SELECT (tenant_id, id, roles) ON app.membership TO owner_cases_erase;
GRANT SELECT (tenant_id, policy, days) ON app.retention_policy TO owner_cases_erase;
GRANT INSERT (tenant_id, id, request_id, actor_kind, actor_id, action, entity_type, entity_id,
              changes, reach_record_type, reach_record_id)
   ON app.audit_event TO owner_cases_erase;
GRANT SELECT (active) ON app.restore_mode TO owner_cases_erase;
GRANT SELECT (tenant_id, subject_party_id, kind),
      INSERT (tenant_id, subject_party_id, kind, audit_event_id)
   ON app.erasure_ledger TO owner_cases_erase;
ALTER POLICY restore_mode_select ON app.restore_mode
  TO app_api, app_worker, migrator, owner_party_erase_party, owner_app_destroy_subject_key,
     owner_app_erase_file, owner_app_reapply_erasure_ledger, owner_cases_erase;
ALTER TABLE app.erasure_ledger DROP CONSTRAINT erasure_ledger_kind_check;
ALTER TABLE app.erasure_ledger ADD CONSTRAINT erasure_ledger_kind_check
  CHECK (kind IN ('party_erased', 'subject_key_destroyed', 'case_client_erased'));
GRANT SELECT (tenant_id, case_id), UPDATE (body, names_others) ON cases.contact
   TO owner_cases_erase;
GRANT SELECT (tenant_id, case_id), UPDATE (answers) ON cases.assessment TO owner_cases_erase;
GRANT SELECT (tenant_id, case_id), UPDATE (title, detail) ON cases.goal TO owner_cases_erase;
GRANT SELECT (tenant_id, case_id, done_by), UPDATE (title, other_name) ON cases.action
   TO owner_cases_erase;
GRANT SELECT (tenant_id, case_id), UPDATE (place, note) ON cases.appointment TO owner_cases_erase;
GRANT SELECT (tenant_id, case_id, ended_on), UPDATE (detail, end_note) ON cases.flag
   TO owner_cases_erase;
GRANT SELECT (tenant_id, case_id), UPDATE (note) ON cases.outcome TO owner_cases_erase;
GRANT SELECT (tenant_id, case_id, file_id), UPDATE (title) ON cases.document TO owner_cases_erase;
GRANT SELECT (tenant_id, id, erased_at), UPDATE (erased_at) ON app.file TO owner_cases_erase;
REVOKE ALL ON FUNCTION cases.erase(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cases.erase(text, uuid, uuid) TO app_api, app_worker;
GRANT CREATE ON SCHEMA cases TO owner_cases_erase;
ALTER FUNCTION cases.erase(text, uuid, uuid) OWNER TO owner_cases_erase;
REVOKE CREATE ON SCHEMA cases FROM owner_cases_erase;

-- Re-applying the erasure ledger after a restore, as migration 0049, now with
-- the cases of each person erased again, and each client erased by
-- themselves, who is in no other tool.
GRANT USAGE ON SCHEMA cases TO owner_app_reapply_erasure_ledger;
SET LOCAL ROLE owner_cases_erase;
GRANT EXECUTE ON FUNCTION cases.erase(text, uuid, uuid) TO owner_app_reapply_erasure_ledger;
RESET ROLE;
GRANT CREATE ON SCHEMA app TO owner_app_reapply_erasure_ledger;
SET LOCAL ROLE owner_app_reapply_erasure_ledger;
CREATE OR REPLACE FUNCTION app.reapply_erasure_ledger()
  RETURNS jsonb
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  reapply_tenant CONSTANT uuid := app.current_tenant_id();
  restore_request uuid;
  entry record;
  party_status text;
  member record;
  application record;
  linked_file uuid;
  field_count integer;
  entries integer := 0;
  re_erased integer := 0;
  keys_destroyed integer := 0;
  absent integer := 0;
  memberships_removed integer := 0;
  answers_cleared integer := 0;
  files_erased integer := 0;
  cleared jsonb;
  cases_erased integer := 0;
  counts jsonb;
BEGIN
  IF reapply_tenant IS NULL THEN
    RAISE EXCEPTION 'Re-applying the erasure ledger needs a tenant.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  SELECT m.request_id INTO restore_request FROM app.restore_mode m WHERE m.active;
  IF restore_request IS NULL THEN
    RAISE EXCEPTION 'The erasure ledger is re-applied only in restore mode.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  FOR entry IN
    SELECT l.subject_party_id, l.kind
      FROM app.erasure_ledger l
     WHERE l.tenant_id = reapply_tenant
     ORDER BY l.kind, l.erased_at, l.id
  LOOP
    entries := entries + 1;
    IF entry.kind = 'case_client_erased' THEN
      cleared := cases.erase('ledger', entry.subject_party_id, restore_request);
      IF cleared IS NULL THEN
        absent := absent + 1;
      ELSE
        cases_erased := cases_erased + pg_catalog.jsonb_array_length(cleared -> 'cases');
      END IF;
      CONTINUE;
    END IF;
    SELECT p.status INTO party_status
      FROM party.party p
     WHERE p.tenant_id = reapply_tenant AND p.id = entry.subject_party_id;
    IF NOT FOUND THEN
      absent := absent + 1;
      CONTINUE;
    END IF;
    IF entry.kind = 'subject_key_destroyed' THEN
      IF app.destroy_subject_key(entry.subject_party_id) THEN
        keys_destroyed := keys_destroyed + 1;
      END IF;
      CONTINUE;
    END IF;

    IF party_status <> 'erased' THEN
      SELECT m.id, m.status, m.roles INTO member
        FROM party.person p
        JOIN app.membership m ON m.tenant_id = p.tenant_id AND m.user_id = p.user_id
       WHERE p.tenant_id = reapply_tenant AND p.id = entry.subject_party_id
         AND m.status <> 'removed';
      IF member.id IS NOT NULL THEN
        IF member.status = 'active' AND 'tenant_admin' = ANY (member.roles)
           AND NOT EXISTS (SELECT FROM app.membership a
                            WHERE a.tenant_id = reapply_tenant AND a.id <> member.id
                              AND a.status = 'active' AND 'tenant_admin' = ANY (a.roles)) THEN
          RAISE EXCEPTION 'Re-applying the erasure ledger stopped: removing this membership would leave the tenant with no admin.'
            USING ERRCODE = 'ER001';
        END IF;
        UPDATE app.membership m SET status = 'removed'
         WHERE m.tenant_id = reapply_tenant AND m.id = member.id;
        INSERT INTO app.audit_event (tenant_id, request_id, actor_kind, action, entity_type,
                                     entity_id, changes)
        VALUES (reapply_tenant, restore_request, 'system', 'platform.membership.removed',
                'platform.membership', member.id,
                pg_catalog.jsonb_build_object('app.membership.status',
                  pg_catalog.jsonb_build_object('before', member.status, 'after', 'removed')));
        memberships_removed := memberships_removed + 1;
      END IF;
      PERFORM party.erase_party(entry.subject_party_id, NULL);
      re_erased := re_erased + 1;
    END IF;
    cleared := cases.erase('person', entry.subject_party_id, restore_request);
    cases_erased := cases_erased + pg_catalog.jsonb_array_length(cleared -> 'cases');

    FOR application IN
      SELECT a.id,
             ARRAY(SELECT stored.key
                     FROM pg_catalog.jsonb_object_keys(a.answers) AS stored(key)
                    WHERE NOT EXISTS (
                      SELECT FROM pg_catalog.jsonb_array_elements(v.definition -> 'sections') AS s(section),
                                  pg_catalog.jsonb_array_elements(section -> 'fields') AS f(field)
                       WHERE field ->> 'id' = stored.key AND field ->> 'type' <> 'content'
                         AND field ->> 'classification' IN ('public', 'internal'))) AS field_ids
        FROM grants.application a
        JOIN grants.form_version v ON v.tenant_id = a.tenant_id AND v.id = a.form_version_id
       WHERE a.tenant_id = reapply_tenant AND a.applicant_person_id = entry.subject_party_id
    LOOP
      field_count := pg_catalog.cardinality(application.field_ids);
      IF field_count > 0 THEN
        FOR batch IN 0 .. (field_count - 1) / 500 LOOP
          answers_cleared := answers_cleared
            + grants.clear_answer_fields(application.id,
                application.field_ids[batch * 500 + 1 : (batch + 1) * 500]);
        END LOOP;
      END IF;
      FOR linked_file IN
        SELECT l.file_id
          FROM grants.application_file l
         WHERE l.tenant_id = reapply_tenant AND l.application_id = application.id
         ORDER BY l.file_id
      LOOP
        IF app.erase_file(linked_file, NULL) THEN
          files_erased := files_erased + 1;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;

  counts := pg_catalog.jsonb_build_object(
    'entries', entries, 're_erased', re_erased, 'keys_destroyed', keys_destroyed,
    'absent', absent, 'memberships_removed', memberships_removed,
    'answers_cleared', answers_cleared, 'files_erased', files_erased,
    'cases_erased', cases_erased);
  INSERT INTO app.audit_event (tenant_id, request_id, actor_kind, action, entity_type, entity_id,
                               changes)
  VALUES (reapply_tenant, restore_request, 'system', 'platform.erasure_ledger.reapplied',
          'platform.erasure_ledger', reapply_tenant, counts);
  RETURN counts;
END
$function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA app FROM owner_app_reapply_erasure_ledger;

-- How many, by service and month, over every case. Numbers only: who may
-- see them is the route's to decide, and the warehouse leaves out any under
-- five. `waited` is how many cases `wait_days` is the middle of. The last
-- month is the one now, so its ends are as they stand.
CREATE FUNCTION cases.counts(months integer)
  RETURNS TABLE (service_id uuid, month date, referred integer, opened integer, closed integer,
                 declined integer, waiting integer, open integer, waited integer,
                 wait_days numeric)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  WITH span AS (
    SELECT m::date AS month, (m + interval '1 month')::date AS next
      FROM pg_catalog.generate_series(
             pg_catalog.date_trunc('month', pg_catalog.now())
               - pg_catalog.make_interval(months => LEAST(GREATEST(counts.months, 1), 60) - 1),
             pg_catalog.date_trunc('month', pg_catalog.now()), interval '1 month') AS m
  ), step AS (
    SELECT e.service_id, e.case_id, e.kind, e.to_state, e.happened_on,
           lead(e.happened_on) OVER (PARTITION BY e.case_id
                                     ORDER BY e.happened_on, e.step) AS until
      FROM cases.case_event e
     WHERE e.tenant_id = app.current_tenant_id() AND e.kind IN ('state', 'service')
  )
  SELECT s.id, span.month,
         (count(*) FILTER (WHERE x.kind = 'state' AND x.to_state = 'referred'
            AND x.happened_on >= span.month))::integer,
         (count(*) FILTER (WHERE x.kind = 'state' AND x.to_state = 'open'
            AND x.happened_on >= span.month))::integer,
         (count(*) FILTER (WHERE x.kind = 'state' AND x.to_state = 'closed'
            AND x.happened_on >= span.month))::integer,
         (count(*) FILTER (WHERE x.kind = 'state' AND x.to_state = 'declined'
            AND x.happened_on >= span.month))::integer,
         (count(*) FILTER (WHERE x.to_state IN ('referred', 'waiting')
            AND (x.until IS NULL OR x.until >= span.next)))::integer,
         (count(*) FILTER (WHERE x.to_state = 'open'
            AND (x.until IS NULL OR x.until >= span.next)))::integer,
         (SELECT count(*)::integer FROM cases."case" c
           WHERE c.tenant_id = s.tenant_id AND c.service_id = s.id
             AND c.opened_on >= span.month AND c.opened_on < span.next),
         (SELECT (percentile_cont(0.5) WITHIN GROUP (
                    ORDER BY (c.opened_on - c.referred_on)::double precision))::numeric(8, 1)
            FROM cases."case" c
           WHERE c.tenant_id = s.tenant_id AND c.service_id = s.id
             AND c.opened_on >= span.month AND c.opened_on < span.next)
    FROM cases.service s
   CROSS JOIN span
    LEFT JOIN step x ON x.service_id = s.id AND x.happened_on < span.next
   WHERE s.tenant_id = app.current_tenant_id()
   GROUP BY s.tenant_id, s.id, span.month, span.next
   ORDER BY span.month, s.id;
END;

GRANT USAGE ON SCHEMA app, cases TO owner_cases_counts;
GRANT EXECUTE ON FUNCTION app.current_tenant_id() TO owner_cases_counts;
GRANT SELECT (tenant_id, id) ON cases.service TO owner_cases_counts;
GRANT SELECT (tenant_id, case_id, service_id, kind, to_state, happened_on, step)
   ON cases.case_event TO owner_cases_counts;
GRANT SELECT (tenant_id, service_id, referred_on, opened_on) ON cases."case" TO owner_cases_counts;
REVOKE ALL ON FUNCTION cases.counts(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cases.counts(integer) TO app_api, app_warehouse;
GRANT CREATE ON SCHEMA cases TO owner_cases_counts;
ALTER FUNCTION cases.counts(integer) OWNER TO owner_cases_counts;
REVOKE CREATE ON SCHEMA cases FROM owner_cases_counts;

-- The same months again, by what a manager plans with: whose caseload the
-- open cases are in at the end of each, and what the cases that came in or
-- closed in it were, and how many days those that opened had waited. `code`
-- is a member, a team, an outcome, a number of days or a code from the
-- settings. Numbers only, as above, and never sent to the warehouse.
CREATE FUNCTION cases.breakdown(months integer)
  RETURNS TABLE (service_id uuid, month date, kind text, code text, result text, cases integer)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  WITH span AS (
    SELECT m::date AS month, (m + interval '1 month')::date AS next
      FROM pg_catalog.generate_series(
             pg_catalog.date_trunc('month', pg_catalog.now())
               - pg_catalog.make_interval(months => LEAST(GREATEST(breakdown.months, 1), 60) - 1),
             pg_catalog.date_trunc('month', pg_catalog.now()), interval '1 month') AS m
  ), step AS (
    SELECT e.service_id, e.case_id, e.to_state, e.happened_on,
           lead(e.happened_on) OVER (PARTITION BY e.case_id
                                     ORDER BY e.happened_on, e.step) AS until
      FROM cases.case_event e
     WHERE e.tenant_id = app.current_tenant_id() AND e.kind IN ('state', 'service')
  ), load AS (
    SELECT e.case_id, e.kind, e.membership_id, e.team_id, e.happened_on,
           lead(e.happened_on) OVER (PARTITION BY e.case_id, e.membership_id, e.team_id
                                     ORDER BY e.happened_on, e.step) AS until
      FROM cases.case_event e
     WHERE e.tenant_id = app.current_tenant_id() AND e.kind IN ('assigned', 'unassigned')
  )
  SELECT x.service_id, span.month,
         CASE WHEN l.membership_id IS NULL THEN 'team' ELSE 'member' END,
         COALESCE(l.membership_id, l.team_id)::text, NULL::text,
         count(DISTINCT x.case_id)::integer
    FROM span
    JOIN step x ON x.to_state = 'open' AND x.happened_on < span.next
         AND (x.until IS NULL OR x.until >= span.next)
    JOIN load l ON l.case_id = x.case_id AND l.kind = 'assigned' AND l.happened_on < span.next
         AND (l.until IS NULL OR l.until >= span.next)
   GROUP BY x.service_id, span.month, l.membership_id, l.team_id
  UNION ALL
  SELECT c.service_id, span.month, 'source', c.referral_source, NULL, count(*)::integer
    FROM span
    JOIN cases."case" c ON c.tenant_id = app.current_tenant_id()
         AND c.referred_on >= span.month AND c.referred_on < span.next
   GROUP BY c.service_id, span.month, c.referral_source
  UNION ALL
  SELECT c.service_id, span.month, 'end_reason', c.end_reason, NULL, count(*)::integer
    FROM span
    JOIN cases."case" c ON c.tenant_id = app.current_tenant_id() AND c.state = 'closed'
         AND c.closed_on >= span.month AND c.closed_on < span.next
   GROUP BY c.service_id, span.month, c.end_reason
  UNION ALL
  SELECT c.service_id, span.month, 'outcome', o.outcome_id::text, o.result, count(*)::integer
    FROM span
    JOIN cases."case" c ON c.tenant_id = app.current_tenant_id() AND c.state = 'closed'
         AND c.closed_on >= span.month AND c.closed_on < span.next
    JOIN cases.outcome o ON o.tenant_id = c.tenant_id AND o.case_id = c.id
   GROUP BY c.service_id, span.month, o.outcome_id, o.result
  UNION ALL
  SELECT c.service_id, span.month, 'wait', GREATEST(c.opened_on - c.referred_on, 0)::text, NULL,
         count(*)::integer
    FROM span
    JOIN cases."case" c ON c.tenant_id = app.current_tenant_id()
         AND c.opened_on >= span.month AND c.opened_on < span.next
   GROUP BY c.service_id, span.month, GREATEST(c.opened_on - c.referred_on, 0);
END;

GRANT USAGE ON SCHEMA app, cases TO owner_cases_breakdown;
GRANT EXECUTE ON FUNCTION app.current_tenant_id() TO owner_cases_breakdown;
GRANT SELECT (tenant_id, case_id, service_id, kind, to_state, membership_id, team_id, happened_on,
              step)
   ON cases.case_event TO owner_cases_breakdown;
GRANT SELECT (tenant_id, id, service_id, state, referral_source, referred_on, opened_on, closed_on,
              end_reason)
   ON cases."case" TO owner_cases_breakdown;
GRANT SELECT (tenant_id, case_id, outcome_id, result) ON cases.outcome TO owner_cases_breakdown;
REVOKE ALL ON FUNCTION cases.breakdown(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cases.breakdown(integer) TO app_api;
GRANT CREATE ON SCHEMA cases TO owner_cases_breakdown;
ALTER FUNCTION cases.breakdown(integer) OWNER TO owner_cases_breakdown;
REVOKE CREATE ON SCHEMA cases FROM owner_cases_breakdown;

GRANT SELECT (tenant_id, id, name, archived_at) ON cases.service TO app_warehouse;

-- --------------------------------------------------------------- audit log
--
-- An event about a case names the case, always, so the audit log leaves it
-- out for a reader who cannot open that case now (ADR 0037). The settings
-- are nobody's case.

ALTER TABLE app.audit_event ADD CONSTRAINT audit_event_names_case CHECK (
  entity_type !~ '^cases\.'
  OR entity_type IN ('cases.setting', 'cases.service', 'cases.assessment_form')
  OR (entity_type = 'cases.case' AND reach_record_type IS NOT DISTINCT FROM 'cases.case'
      AND reach_record_id IS NOT DISTINCT FROM entity_id)) NOT VALID;
ALTER TABLE app.audit_event VALIDATE CONSTRAINT audit_event_names_case;
CREATE POLICY reach_case_select ON app.audit_event AS RESTRICTIVE FOR SELECT
  TO app_api, app_worker, app_operator
  USING (reach_record_type IS DISTINCT FROM 'cases.case'
         OR cases.reaches_case(reach_record_id, true));

-- -------------------------------------------------------------------- jobs

SELECT pgboss.create_queue('cases.erase_due.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('cases.erase_due',
  '{"policy": "standard", "deadLetter": "cases.erase_due.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('cases.erase_due.dead', 'tenant'), ('cases.erase_due', 'tenant');
