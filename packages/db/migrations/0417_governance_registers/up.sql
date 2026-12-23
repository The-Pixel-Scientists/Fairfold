-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0417, up: risks, policies, incidents and the trustees' own view
-- (#394, ADR 0069).
--
-- - governance.register_setting: one row for a tenant, its own words for
--   likelihood, impact and seriousness, its categories, the scores that
--   count as medium and high, how often things are reviewed, and what
--   happens when a reviewer has declared an interest in an applicant.
-- - governance.risk with risk_rating, one row for each review, so the
--   register can be drawn as it stood on any day.
-- - governance.policy with its versions, and policy_reading: who said they
--   have read which version.
-- - governance.incident with incident_notice: who outside was told.
-- - governance.interest_confirmation: a person saying that what the
--   register holds about them is right.
-- - governance.trustee_access: a person the tenant has let into the portal's
--   trustee pages, tied to the account that took up the invitation. An
--   address is kept only while the invitation waits.
--
-- A rating, a reading and a confirmation are never changed or removed. An
-- approved version of a policy never changes. Nothing here awards, pays or
-- stops anything: a person decides (rule 9).

CREATE TABLE governance.register_setting (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  likelihood_words text[] NOT NULL CHECK (cardinality(likelihood_words) = 5),
  impact_words text[] NOT NULL CHECK (cardinality(impact_words) = 5),
  severity_words text[] NOT NULL CHECK (cardinality(severity_words) = 4),
  -- A risk's score is its likelihood times its impact, from 1 to 25.
  medium_from smallint NOT NULL CHECK (medium_from BETWEEN 2 AND 24),
  high_from smallint NOT NULL CHECK (high_from BETWEEN 3 AND 25),
  risk_categories text[] NOT NULL CHECK (cardinality(risk_categories) BETWEEN 1 AND 30),
  policy_categories text[] NOT NULL CHECK (cardinality(policy_categories) BETWEEN 1 AND 30),
  incident_kinds text[] NOT NULL CHECK (cardinality(incident_kinds) BETWEEN 1 AND 30),
  risk_review_months smallint NOT NULL CHECK (risk_review_months BETWEEN 1 AND 24),
  policy_review_months smallint NOT NULL CHECK (policy_review_months BETWEEN 1 AND 60),
  interests_months smallint NOT NULL CHECK (interests_months BETWEEN 1 AND 36),
  review_conflict_rule text NOT NULL CHECK (review_conflict_rule IN ('warn', 'stop')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT register_setting_once UNIQUE (tenant_id),
  CONSTRAINT register_setting_bands CHECK (high_from > medium_from),
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('governance.register_setting');
SELECT app.deny_command('governance.register_setting', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.register_setting
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON governance.register_setting
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      INSERT (tenant_id, likelihood_words, impact_words, severity_words, medium_from, high_from,
              risk_categories, policy_categories, incident_kinds, risk_review_months,
              policy_review_months, interests_months, review_conflict_rule, updated_by),
      UPDATE (likelihood_words, impact_words, severity_words, medium_from, high_from,
              risk_categories, policy_categories, incident_kinds, risk_review_months,
              policy_review_months, interests_months, review_conflict_rule, updated_by)
   ON governance.register_setting TO app_api;

CREATE TABLE governance.risk (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
  category text NOT NULL CHECK (char_length(category) BETWEEN 1 AND 100),
  owner_id uuid,
  board_id uuid,
  response text NOT NULL DEFAULT 'reduce' CHECK (response IN ('reduce', 'accept', 'share', 'avoid')),
  controls text NOT NULL DEFAULT '' CHECK (char_length(controls) <= 4000),
  -- As the latest rating left them, so lists sort without reading ratings.
  likelihood smallint NOT NULL CHECK (likelihood BETWEEN 1 AND 5),
  impact smallint NOT NULL CHECK (impact BETWEEN 1 AND 5),
  target_likelihood smallint CHECK (target_likelihood BETWEEN 1 AND 5),
  target_impact smallint CHECK (target_impact BETWEEN 1 AND 5),
  identified_on date NOT NULL,
  next_review_on date,
  closed_on date,
  closed_reason text NOT NULL DEFAULT '' CHECK (char_length(closed_reason) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT risk_target CHECK ((target_likelihood IS NULL) = (target_impact IS NULL)),
  CONSTRAINT risk_closed CHECK (closed_on IS NOT NULL OR closed_reason = ''),
  FOREIGN KEY (tenant_id, owner_id) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, board_id) REFERENCES governance.board (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX risk_open ON governance.risk (tenant_id, next_review_on) WHERE closed_on IS NULL;
CREATE INDEX risk_owner_id ON governance.risk (tenant_id, owner_id);
CREATE INDEX risk_board_id ON governance.risk (tenant_id, board_id);
CREATE INDEX risk_created_by ON governance.risk (tenant_id, created_by);
CREATE INDEX risk_updated_by ON governance.risk (tenant_id, updated_by);
SELECT app.enable_tenant_rls('governance.risk');
SELECT app.deny_command('governance.risk', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.risk
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON governance.risk
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      INSERT (tenant_id, title, description, category, owner_id, board_id, response, controls,
              likelihood, impact, target_likelihood, target_impact, identified_on, next_review_on,
              created_by, updated_by),
      UPDATE (title, description, category, owner_id, board_id, response, controls, likelihood,
              impact, target_likelihood, target_impact, identified_on, next_review_on, closed_on,
              closed_reason, updated_by)
   ON governance.risk TO app_api;

-- A risk as it was judged on a day. The first is made with the risk.
CREATE TABLE governance.risk_rating (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  risk_id uuid NOT NULL,
  rated_on date NOT NULL,
  likelihood smallint NOT NULL CHECK (likelihood BETWEEN 1 AND 5),
  impact smallint NOT NULL CHECK (impact BETWEEN 1 AND 5),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  rated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, risk_id) REFERENCES governance.risk (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, rated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX risk_rating_risk ON governance.risk_rating (tenant_id, risk_id, rated_on, created_at);
CREATE INDEX risk_rating_rated_by ON governance.risk_rating (tenant_id, rated_by);
SELECT app.enable_tenant_rls('governance.risk_rating');
SELECT app.deny_command('governance.risk_rating', 'UPDATE');
SELECT app.deny_command('governance.risk_rating', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.risk_rating
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
GRANT SELECT, INSERT (tenant_id, risk_id, rated_on, likelihood, impact, note, rated_by)
   ON governance.risk_rating TO app_api;

CREATE TABLE governance.risk_task (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL,
  risk_id uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT risk_task_once UNIQUE (tenant_id, task_id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES app.task (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, risk_id) REFERENCES governance.risk (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX risk_task_risk ON governance.risk_task (tenant_id, risk_id);
SELECT app.enable_tenant_rls('governance.risk_task');
SELECT app.deny_command('governance.risk_task', 'UPDATE');
SELECT app.deny_command('governance.risk_task', 'DELETE');
GRANT SELECT, INSERT (tenant_id, task_id, risk_id) ON governance.risk_task TO app_api;

CREATE TABLE governance.policy (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  summary text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 2000),
  category text NOT NULL CHECK (char_length(category) BETWEEN 1 AND 100),
  owner_id uuid,
  -- The group that approves it, where one does.
  board_id uuid,
  review_months smallint NOT NULL CHECK (review_months BETWEEN 1 AND 60),
  next_review_on date,
  staff_read boolean NOT NULL DEFAULT false,
  trustees_read boolean NOT NULL DEFAULT false,
  retired_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, owner_id) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, board_id) REFERENCES governance.board (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX policy_owner_id ON governance.policy (tenant_id, owner_id);
CREATE INDEX policy_board_id ON governance.policy (tenant_id, board_id);
CREATE INDEX policy_created_by ON governance.policy (tenant_id, created_by);
CREATE INDEX policy_updated_by ON governance.policy (tenant_id, updated_by);
SELECT app.enable_tenant_rls('governance.policy');
SELECT app.deny_command('governance.policy', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.policy
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON governance.policy
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      INSERT (tenant_id, title, summary, category, owner_id, board_id, review_months,
              next_review_on, staff_read, trustees_read, created_by, updated_by),
      UPDATE (title, summary, category, owner_id, board_id, review_months, next_review_on,
              staff_read, trustees_read, retired_on, updated_by)
   ON governance.policy TO app_api;

-- A policy's wording: words typed here, a file, or both. One draft at a
-- time. The version in force is the approved one with the highest number
-- whose effective_on has come.
CREATE TABLE governance.policy_version (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_id uuid NOT NULL,
  number smallint NOT NULL CHECK (number BETWEEN 1 AND 1000),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 100000),
  file_id uuid,
  change_note text NOT NULL DEFAULT '' CHECK (char_length(change_note) <= 2000),
  approved_at timestamptz,
  approved_by uuid,
  approved_on date,
  effective_on date,
  -- The decision that approved it, where a group did.
  decision_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, policy_id, number),
  UNIQUE (tenant_id, file_id),
  CONSTRAINT policy_version_approval CHECK (
    num_nonnulls(approved_at, approved_by, approved_on, effective_on) IN (0, 4)
    AND (approved_at IS NOT NULL OR decision_id IS NULL)),
  CONSTRAINT policy_version_wording CHECK (approved_at IS NULL OR body <> '' OR file_id IS NOT NULL),
  FOREIGN KEY (tenant_id, policy_id) REFERENCES governance.policy (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, file_id) REFERENCES app.file (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, approved_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, decision_id) REFERENCES governance.decision_record (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX policy_version_draft ON governance.policy_version (tenant_id, policy_id)
  WHERE approved_at IS NULL;
CREATE INDEX policy_version_decision_id ON governance.policy_version (tenant_id, decision_id);
CREATE INDEX policy_version_approved_by ON governance.policy_version (tenant_id, approved_by);
CREATE INDEX policy_version_created_by ON governance.policy_version (tenant_id, created_by);
CREATE INDEX policy_version_updated_by ON governance.policy_version (tenant_id, updated_by);
SELECT app.enable_tenant_rls('governance.policy_version');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.policy_version
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON governance.policy_version
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- An approved version never changes and never goes. The approval takes the
-- database's time.
CREATE FUNCTION governance.keep_approved_version()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.approved_at IS NOT NULL THEN
    RAISE EXCEPTION 'An approved version of a policy never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NEW.approved_at IS NOT NULL THEN
    NEW.approved_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_approved BEFORE UPDATE OR DELETE ON governance.policy_version
  FOR EACH ROW EXECUTE FUNCTION governance.keep_approved_version();

-- A version's file is linked while the version names it (ADR 0030).
CREATE FUNCTION governance.link_file()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  was uuid;
  now_is uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN was := OLD.file_id; END IF;
  IF TG_OP <> 'DELETE' THEN now_is := NEW.file_id; END IF;
  IF was IS NOT DISTINCT FROM now_is THEN RETURN NULL; END IF;
  IF was IS NOT NULL THEN PERFORM app.release_file(was); END IF;
  IF now_is IS NOT NULL THEN PERFORM app.link_file(now_is); END IF;
  RETURN NULL;
END
$function$;
CREATE TRIGGER link_file AFTER INSERT OR UPDATE OR DELETE ON governance.policy_version
  FOR EACH ROW EXECUTE FUNCTION governance.link_file();
GRANT SELECT, DELETE,
      INSERT (tenant_id, policy_id, number, body, file_id, change_note, created_by, updated_by),
      UPDATE (body, file_id, change_note, approved_at, approved_by, approved_on, effective_on,
              decision_id, updated_by)
   ON governance.policy_version TO app_api;

CREATE TABLE governance.policy_reading (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_version_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT policy_reading_once UNIQUE (tenant_id, policy_version_id, membership_id),
  FOREIGN KEY (tenant_id, policy_version_id) REFERENCES governance.policy_version (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX policy_reading_membership_id ON governance.policy_reading (tenant_id, membership_id);
SELECT app.enable_tenant_rls('governance.policy_reading');
SELECT app.deny_command('governance.policy_reading', 'UPDATE');
SELECT app.deny_command('governance.policy_reading', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.policy_reading
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
GRANT SELECT, INSERT (tenant_id, policy_version_id, membership_id)
   ON governance.policy_reading TO app_api;
-- A copy of a person's data says which policies they read.
GRANT SELECT ON governance.policy_reading TO app_worker;

CREATE TABLE governance.incident (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  kind text NOT NULL CHECK (char_length(kind) BETWEEN 1 AND 100),
  severity smallint NOT NULL CHECK (severity BETWEEN 1 AND 4),
  happened_on date NOT NULL,
  reported_on date NOT NULL,
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 10000),
  done text NOT NULL DEFAULT '' CHECK (char_length(done) <= 10000),
  lessons text NOT NULL DEFAULT '' CHECK (char_length(lessons) <= 10000),
  owner_id uuid,
  risk_id uuid,
  closed_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT incident_dates CHECK (reported_on >= happened_on AND closed_on >= reported_on),
  FOREIGN KEY (tenant_id, owner_id) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, risk_id) REFERENCES governance.risk (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX incident_happened ON governance.incident (tenant_id, happened_on);
CREATE INDEX incident_owner_id ON governance.incident (tenant_id, owner_id);
CREATE INDEX incident_risk_id ON governance.incident (tenant_id, risk_id);
CREATE INDEX incident_created_by ON governance.incident (tenant_id, created_by);
CREATE INDEX incident_updated_by ON governance.incident (tenant_id, updated_by);
SELECT app.enable_tenant_rls('governance.incident');
SELECT app.deny_command('governance.incident', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.incident
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON governance.incident
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      INSERT (tenant_id, title, kind, severity, happened_on, reported_on, description, done,
              lessons, owner_id, risk_id, created_by, updated_by),
      UPDATE (title, kind, severity, happened_on, reported_on, description, done, lessons,
              owner_id, risk_id, closed_on, updated_by)
   ON governance.incident TO app_api;

-- A body outside the organisation that an incident was reported to, such as
-- a regulator, an insurer or the police.
CREATE TABLE governance.incident_notice (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id uuid NOT NULL,
  told text NOT NULL CHECK (char_length(told) BETWEEN 1 AND 200),
  told_on date NOT NULL,
  reference text NOT NULL DEFAULT '' CHECK (char_length(reference) <= 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, incident_id) REFERENCES governance.incident (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX incident_notice_incident_id ON governance.incident_notice (tenant_id, incident_id);
CREATE INDEX incident_notice_created_by ON governance.incident_notice (tenant_id, created_by);
SELECT app.enable_tenant_rls('governance.incident_notice');
SELECT app.deny_command('governance.incident_notice', 'UPDATE');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.incident_notice
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
GRANT SELECT, DELETE, INSERT (tenant_id, incident_id, told, told_on, reference, created_by)
   ON governance.incident_notice TO app_api;

CREATE TABLE governance.incident_task (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL,
  incident_id uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT incident_task_once UNIQUE (tenant_id, task_id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES app.task (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, incident_id) REFERENCES governance.incident (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX incident_task_incident ON governance.incident_task (tenant_id, incident_id);
SELECT app.enable_tenant_rls('governance.incident_task');
SELECT app.deny_command('governance.incident_task', 'UPDATE');
SELECT app.deny_command('governance.incident_task', 'DELETE');
GRANT SELECT, INSERT (tenant_id, task_id, incident_id) ON governance.incident_task TO app_api;

CREATE TABLE governance.interest_confirmation (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id uuid NOT NULL,
  confirmed_on date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, confirmed_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX interest_confirmation_person
  ON governance.interest_confirmation (tenant_id, person_id, confirmed_on DESC);
CREATE INDEX interest_confirmation_confirmed_by ON governance.interest_confirmation (tenant_id, confirmed_by);
SELECT app.enable_tenant_rls('governance.interest_confirmation');
SELECT app.deny_command('governance.interest_confirmation', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.interest_confirmation
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id
  ON governance.interest_confirmation
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
-- person_id moves in a merge, and nothing else does.
GRANT SELECT, INSERT (tenant_id, person_id, confirmed_on, confirmed_by), UPDATE (person_id)
   ON governance.interest_confirmation TO app_api;
GRANT SELECT ON governance.interest_confirmation TO app_worker;

CREATE TABLE governance.trustee_access (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'ended')),
  email text CHECK (char_length(email) BETWEEN 3 AND 320),
  token_hash text CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz,
  membership_id uuid,
  accepted_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT trustee_access_waiting CHECK (
    (status = 'invited') = (email IS NOT NULL AND token_hash IS NOT NULL AND expires_at IS NOT NULL)
    AND (status = 'invited' OR num_nonnulls(email, token_hash, expires_at) = 0)),
  CONSTRAINT trustee_access_account CHECK (
    (membership_id IS NULL) = (accepted_at IS NULL)
    AND (status <> 'active' OR membership_id IS NOT NULL)
    AND (status <> 'invited' OR membership_id IS NULL)),
  CONSTRAINT trustee_access_ended CHECK ((status = 'ended') = (ended_at IS NOT NULL)),
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX trustee_access_person ON governance.trustee_access (tenant_id, person_id)
  WHERE status <> 'ended';
CREATE UNIQUE INDEX trustee_access_membership ON governance.trustee_access (tenant_id, membership_id)
  WHERE status = 'active';
CREATE INDEX trustee_access_token ON governance.trustee_access (tenant_id, token_hash);
CREATE INDEX trustee_access_created_by ON governance.trustee_access (tenant_id, created_by);
CREATE INDEX trustee_access_updated_by ON governance.trustee_access (tenant_id, updated_by);
SELECT app.enable_tenant_rls('governance.trustee_access');
SELECT app.deny_command('governance.trustee_access', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.trustee_access
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON governance.trustee_access
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- The database's own times. Ended access never comes back: a new invitation
-- is a new row.
CREATE FUNCTION governance.stamp_trustee_access()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.status := 'invited';
    NEW.expires_at := pg_catalog.now() + interval '14 days';
    RETURN NEW;
  END IF;
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF OLD.status = 'ended' OR NEW.status = 'invited' THEN
    RAISE EXCEPTION 'Access that has ended stays ended.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  NEW.email := NULL;
  NEW.token_hash := NULL;
  NEW.expires_at := NULL;
  IF NEW.status = 'active' THEN NEW.accepted_at := pg_catalog.now(); END IF;
  IF NEW.status = 'ended' THEN NEW.ended_at := pg_catalog.now(); END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER stamp_trustee_access BEFORE INSERT OR UPDATE OF status ON governance.trustee_access
  FOR EACH ROW EXECUTE FUNCTION governance.stamp_trustee_access();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id, email, token_hash
  ON governance.trustee_access
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
GRANT SELECT,
      INSERT (tenant_id, person_id, email, token_hash, created_by, updated_by),
      UPDATE (person_id, status, membership_id, updated_by)
   ON governance.trustee_access TO app_api;
-- The erasure job ends an erased person's access.
GRANT SELECT, UPDATE (status) ON governance.trustee_access TO app_worker;

-- Whether an event's actor was staff (migration 0016). A trustee's role is a
-- portal role too, and one person may hold it beside a console role: somebody
-- on the team who also sits on the board stays staff. Holding it alone, a
-- trustee reads as anybody else in the portal does.
CREATE OR REPLACE FUNCTION app.set_audit_actor_member_kind()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  NEW.actor_member_kind := NULL;
  IF NEW.actor_kind = 'user' THEN
    SELECT CASE WHEN 'applicant' = ANY (m.roles) OR m.roles <@ ARRAY['trustee']
                THEN 'applicant' ELSE 'staff' END
      INTO NEW.actor_member_kind
      FROM app.membership m
     WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.actor_id;
  END IF;
  RETURN NEW;
END
$function$;

-- The warehouse reads the registers' ids, codes, numbers and dates, and the
-- names of risks and policies: never an incident's title or any wording.
GRANT SELECT (tenant_id, id, title, category, board_id, response, likelihood, impact, target_likelihood, target_impact, identified_on, next_review_on, closed_on)
   ON governance.risk TO app_warehouse;
GRANT SELECT (tenant_id, id, risk_id, rated_on, likelihood, impact)
   ON governance.risk_rating TO app_warehouse;
GRANT SELECT (tenant_id, id, title, category, board_id, next_review_on, staff_read, trustees_read, retired_on, created_at)
   ON governance.policy TO app_warehouse;
GRANT SELECT (tenant_id, id, kind, severity, happened_on, reported_on, risk_id, closed_on)
   ON governance.incident TO app_warehouse;
