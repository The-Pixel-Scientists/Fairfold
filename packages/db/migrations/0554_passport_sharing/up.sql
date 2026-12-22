-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0554, up: sharing an organisation's profile with a funder on
-- the same install (issue 364, ADR 0084). Lists and caps copy the contracts
-- in modules/passport/src/contracts/sharing.ts; test/passport/contracts.test.ts
-- reads them back.
--
-- Every table is a tenant table under app.enable_tenant_rls(). A funder's
-- workspace holds its requests and the copies it was given; an
-- organisation's holds the funders it knows and what it shared. Nothing
-- reads across but four definer functions at the end of this file, each
-- with an owner of its own that owns nothing else. Each checks that both
-- workspaces are active and have the tool on, and none takes a tenant id
-- from its caller:
--
--   open_request(token_hash)        an organisation opens the request a code names
--   deliver_share(share_id)         an answered share reaches the funder
--   copy_shared_file(document_id)   one shared document's file reaches the funder
--   ask_again(request_id)           a funder it knows asks for a newer copy
--
-- What an organisation approved is fixed on both sides. Its own record of
-- it changes no more, and the funder's copy has no way to be changed. The
-- one exception is a person's name, which erasure clears on each side.

-- The funder's side.

-- A set of questions a request can start from.
CREATE TABLE passport.request_template (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100)
    CONSTRAINT request_template_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  sections text[] NOT NULL
    CONSTRAINT request_template_sections_known CHECK (sections <@ ARRAY['details', 'contact', 'people', 'figures', 'bank', 'extra_details']
      AND cardinality(sections) <= 6),
  documents jsonb NOT NULL
    CONSTRAINT request_template_documents_list CHECK (jsonb_typeof(documents) = 'array'
      AND jsonb_array_length(documents) <= 30),
  for_applicants boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX request_template_name ON passport.request_template (tenant_id, lower(name));
-- The one set an applicant may start a request from themselves.
CREATE UNIQUE INDEX request_template_for_applicants ON passport.request_template (tenant_id)
  WHERE for_applicants;
SELECT app.enable_tenant_rls('passport.request_template');
CREATE TRIGGER set_created_at BEFORE INSERT ON passport.request_template
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON passport.request_template
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, DELETE,
      INSERT (tenant_id, name, sections, documents, for_applicants, created_by, updated_by),
      UPDATE (name, sections, documents, for_applicants, updated_by)
   ON passport.request_template TO app_api;

-- A funder asks an organisation for its profile. The code it gives is kept
-- as a hash and works once. application_id is an application in grants,
-- which the API checks; no key crosses the two schemas. A request made
-- without a code names the profile it follows in asked_from.
CREATE TABLE passport.profile_request (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  application_id uuid,
  purpose text NOT NULL CHECK (char_length(purpose) BETWEEN 1 AND 200)
    CONSTRAINT profile_request_purpose_text CHECK (purpose !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  sections text[] NOT NULL
    CONSTRAINT profile_request_sections_known CHECK (sections <@ ARRAY['details', 'contact', 'people', 'figures', 'bank', 'extra_details']
      AND cardinality(sections) <= 6),
  documents jsonb NOT NULL
    CONSTRAINT profile_request_documents_list CHECK (jsonb_typeof(documents) = 'array'
      AND jsonb_array_length(documents) <= 30),
  closes_on date NOT NULL,
  token_hash bytea UNIQUE CHECK (octet_length(token_hash) = 32),
  token_expires_at timestamptz,
  asked_from uuid,
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'received', 'refused', 'cancelled')),
  opened_at timestamptz,
  answered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT profile_request_code CHECK ((token_hash IS NULL) = (token_expires_at IS NULL)
    AND (token_hash IS NULL OR (status = 'open' AND opened_at IS NULL))),
  CONSTRAINT profile_request_answer CHECK (
    (status IN ('received', 'refused')) = (answered_at IS NOT NULL)),
  FOREIGN KEY (tenant_id, organisation_id) REFERENCES party.organisation (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX profile_request_organisation
  ON passport.profile_request (tenant_id, organisation_id, created_at DESC);
CREATE INDEX profile_request_application
  ON passport.profile_request (tenant_id, application_id) WHERE application_id IS NOT NULL;
CREATE INDEX profile_request_newest ON passport.profile_request (tenant_id, created_at DESC, id);
SELECT app.enable_tenant_rls('passport.profile_request');
CREATE TRIGGER set_created_at BEFORE INSERT ON passport.profile_request
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON passport.profile_request
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE POLICY deny_delete ON passport.profile_request AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF organisation_id
  ON passport.profile_request
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('organisation_id');

-- Only a share answers a request, and a request that is over changes no
-- more, but for the organisation it names when two records are merged.
CREATE FUNCTION passport.keep_request()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.status <> 'open'
     AND (NEW.status, NEW.token_hash, NEW.opened_at, NEW.answered_at)
         IS DISTINCT FROM (OLD.status, OLD.token_hash, OLD.opened_at, OLD.answered_at) THEN
    RAISE EXCEPTION 'A request that has been answered or cancelled does not change.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF current_user IN ('app_api', 'app_worker') AND NEW.status <> OLD.status AND NEW.status <> 'cancelled' THEN
    RAISE EXCEPTION 'Only the organisation''s own answer closes a request.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION passport.keep_request() FROM PUBLIC;
CREATE TRIGGER keep_request BEFORE UPDATE ON passport.profile_request
  FOR EACH ROW EXECUTE FUNCTION passport.keep_request();
GRANT SELECT,
      INSERT (tenant_id, organisation_id, application_id, purpose, sections, documents, closes_on,
              asked_from, created_by, updated_by),
      UPDATE (organisation_id, token_hash, token_expires_at, status, updated_by)
   ON passport.profile_request TO app_api;
-- Erasing the organisation cancels a request it has not answered.
GRANT SELECT, UPDATE (status, token_hash, token_expires_at)
   ON passport.profile_request TO app_worker;

-- The funder's copy of what an organisation approved. It never changes, but
-- for what goes when the funder erases the organisation. source_tenant_id says whose workspace it came from, for
-- ask_again() alone: no app role may read it, and no key names it, so one
-- workspace never holds another one's row in place.
CREATE TABLE passport.received_profile (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  source_tenant_id uuid NOT NULL,
  sections text[] NOT NULL
    CONSTRAINT received_profile_sections_known CHECK (sections <@ ARRAY['details', 'contact', 'people', 'figures', 'bank', 'extra_details']
      AND cardinality(sections) <= 6),
  shared_content jsonb NOT NULL
    CONSTRAINT received_profile_content_object CHECK (jsonb_typeof(shared_content) = 'object'
      AND octet_length(shared_content::text) <= 2000000),
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, request_id),
  FOREIGN KEY (tenant_id, request_id) REFERENCES passport.profile_request (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT
);
CREATE INDEX received_profile_newest ON passport.received_profile (tenant_id, received_at DESC, id);
CREATE INDEX received_profile_source ON passport.received_profile (source_tenant_id);
SELECT app.enable_tenant_rls('passport.received_profile');
SELECT app.deny_command('passport.received_profile', 'INSERT');
SELECT app.deny_command('passport.received_profile', 'DELETE');

-- How to reach an organisation, its bank details and its answers to extra
-- questions go once this tenant has erased it, and nothing else ever does.
-- Its open requests are cancelled then, so nothing more can be delivered;
-- an insert is refused here all the same.
CREATE FUNCTION passport.keep_received_profile()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  organisation uuid;
  erased boolean;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.shared_content IS NOT DISTINCT FROM OLD.shared_content THEN
    RETURN NEW;
  END IF;
  SELECT r.organisation_id INTO organisation FROM passport.profile_request r
   WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.request_id;
  erased := party.is_erased(NEW.tenant_id, organisation);
  IF TG_OP = 'INSERT' THEN
    IF erased THEN
      RAISE EXCEPTION 'Nothing new is kept about an erased organisation.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT erased OR NEW.shared_content IS DISTINCT FROM
     OLD.shared_content || '{"contact": null, "bank": null, "extraDetails": null}' THEN
    RAISE EXCEPTION 'A profile that was received is fixed, and loses its contact details only when the organisation is erased.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION passport.keep_received_profile() FROM PUBLIC;
CREATE TRIGGER keep_received_profile BEFORE INSERT OR UPDATE ON passport.received_profile
  FOR EACH ROW EXECUTE FUNCTION passport.keep_received_profile();
GRANT SELECT (tenant_id, id, request_id, sections, shared_content, received_at)
   ON passport.received_profile TO app_api, app_worker;
GRANT UPDATE (shared_content) ON passport.received_profile TO app_worker;

ALTER TABLE passport.profile_request
  ADD FOREIGN KEY (tenant_id, asked_from) REFERENCES passport.received_profile (tenant_id, id)
    ON DELETE RESTRICT;

-- Somebody in the copy: a name and what they do, matched to a person on
-- record only when a member says so. From then on subject access and
-- erasure reach the row.
CREATE TABLE passport.received_person (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  received_id uuid NOT NULL,
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 999),
  name text CHECK (char_length(name) BETWEEN 1 AND 250)
    CONSTRAINT received_person_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  role text NOT NULL CHECK (char_length(role) BETWEEN 1 AND 100)
    CONSTRAINT received_person_role_text CHECK (role !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  is_trustee boolean NOT NULL,
  is_main_contact boolean NOT NULL,
  is_signatory boolean NOT NULL,
  started_on date,
  person_id uuid,
  matched_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, received_id, position),
  FOREIGN KEY (tenant_id, received_id) REFERENCES passport.received_profile (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, matched_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT
);
CREATE INDEX received_person_person ON passport.received_person (tenant_id, person_id)
  WHERE person_id IS NOT NULL;
SELECT app.enable_tenant_rls('passport.received_person');
SELECT app.deny_command('passport.received_person', 'INSERT');
SELECT app.deny_command('passport.received_person', 'DELETE');
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id
  ON passport.received_person
  FOR EACH ROW WHEN (NEW.person_id IS NOT NULL)
  EXECUTE FUNCTION party.refuse_erased_party('person_id');

-- A name on either side of a share only ever goes, and only for a person
-- this tenant has erased, or in a copy from an organisation it has erased.
CREATE FUNCTION passport.keep_name()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  organisation uuid;
BEGIN
  IF NEW.name IS NOT DISTINCT FROM OLD.name THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'received_person' THEN
    SELECT r.organisation_id INTO organisation
      FROM passport.received_profile p
      JOIN passport.profile_request r ON r.tenant_id = p.tenant_id AND r.id = p.request_id
     WHERE p.tenant_id = OLD.tenant_id AND p.id = (pg_catalog.to_jsonb(OLD) ->> 'received_id')::uuid;
  END IF;
  IF NEW.name IS NOT NULL
     OR NOT (party.is_erased(OLD.tenant_id, OLD.person_id)
             OR party.is_erased(OLD.tenant_id, organisation)) THEN
    RAISE EXCEPTION 'A shared person''s name is fixed, and goes only when they or the organisation are erased.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION passport.keep_name() FROM PUBLIC;
CREATE TRIGGER keep_name BEFORE UPDATE OF name ON passport.received_person
  FOR EACH ROW EXECUTE FUNCTION passport.keep_name();
GRANT SELECT, UPDATE (person_id, matched_by) ON passport.received_person TO app_api;
GRANT SELECT, UPDATE (name) ON passport.received_person TO app_worker;

-- A document in the copy, with its own file once that has been copied.
CREATE TABLE passport.received_document (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  received_id uuid NOT NULL,
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 29),
  title text CHECK (char_length(title) BETWEEN 1 AND 200)
    CONSTRAINT received_document_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  approved_on date,
  expires_on date,
  not_held boolean NOT NULL,
  -- The organisation's own row for it, which copy_shared_file() finds this one by.
  source_document_id uuid NOT NULL UNIQUE,
  file_id uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, received_id, position),
  UNIQUE (tenant_id, file_id),
  CONSTRAINT received_document_held CHECK (NOT not_held OR (title IS NULL AND file_id IS NULL)),
  FOREIGN KEY (tenant_id, received_id) REFERENCES passport.received_profile (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, file_id) REFERENCES app.file (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('passport.received_document');
SELECT app.deny_command('passport.received_document', 'UPDATE');
SELECT app.deny_command('passport.received_document', 'INSERT');
SELECT app.deny_command('passport.received_document', 'DELETE');
-- Its file is linked as it is put in place, in the funder's own tenant and
-- not the caller's, so app.link_file() cannot do it.
CREATE FUNCTION passport.link_received_file()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  UPDATE app.file f SET linked_at = pg_catalog.now()
   WHERE f.tenant_id = NEW.tenant_id AND f.id = NEW.file_id
     AND f.scan_state = 'clean' AND f.linked_at IS NULL AND f.erased_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only a clean file that was never linked can be linked.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NULL;
END
$function$;
REVOKE ALL ON FUNCTION passport.link_received_file() FROM PUBLIC;
CREATE TRIGGER link_file AFTER UPDATE OF file_id ON passport.received_document
  FOR EACH ROW EXECUTE FUNCTION passport.link_received_file();
GRANT SELECT (tenant_id, id, received_id, position, title, approved_on, expires_on, not_held,
              file_id)
   ON passport.received_document TO app_api, app_worker;

-- The organisation's side.

-- A funder the organisation has opened a request from. Its name is copied
-- when a request is opened, so the organisation's own record reads the same
-- whatever becomes of the funder's workspace.
CREATE TABLE passport.funder_connection (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  funder_tenant_id uuid NOT NULL,
  funder_name text NOT NULL CHECK (char_length(funder_name) BETWEEN 1 AND 200)
    CONSTRAINT funder_connection_funder_name_text CHECK (funder_name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  stopped_at timestamptz,
  stopped_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, funder_tenant_id),
  CONSTRAINT funder_connection_other CHECK (funder_tenant_id <> tenant_id),
  CONSTRAINT funder_connection_stop CHECK ((stopped_at IS NULL) = (stopped_by IS NULL)),
  FOREIGN KEY (tenant_id, stopped_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX funder_connection_funder ON passport.funder_connection (funder_tenant_id);
SELECT app.enable_tenant_rls('passport.funder_connection');
CREATE TRIGGER set_created_at BEFORE INSERT ON passport.funder_connection
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON passport.funder_connection
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE POLICY deny_delete ON passport.funder_connection AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);
GRANT SELECT,
      INSERT (tenant_id, funder_tenant_id, funder_name, created_by, updated_by),
      UPDATE (funder_name, stopped_at, stopped_by, updated_by)
   ON passport.funder_connection TO app_api;
GRANT SELECT ON passport.funder_connection TO app_worker;

-- What a funder asked and what the organisation answered. sections are the
-- ones that go; shared_content is fixed with the decision. request_id is the
-- funder's row, in another tenant, so no key can name it. opened_by is null
-- for a request that came without a code.
CREATE TABLE passport.share (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL,
  request_id uuid NOT NULL UNIQUE,
  purpose text NOT NULL CHECK (char_length(purpose) BETWEEN 1 AND 200)
    CONSTRAINT share_purpose_text CHECK (purpose !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  asked_sections text[] NOT NULL
    CONSTRAINT share_asked_sections_known CHECK (asked_sections <@ ARRAY['details', 'contact', 'people', 'figures', 'bank', 'extra_details']
      AND cardinality(asked_sections) <= 6),
  asked_documents jsonb NOT NULL
    CONSTRAINT share_asked_documents_list CHECK (jsonb_typeof(asked_documents) = 'array'
      AND jsonb_array_length(asked_documents) <= 30),
  closes_on date NOT NULL,
  sections text[] NOT NULL
    CONSTRAINT share_sections_known CHECK (sections <@ ARRAY['details', 'contact', 'people', 'figures', 'bank', 'extra_details']
      AND cardinality(sections) <= 6),
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'approved', 'refused')),
  shared_content jsonb
    CONSTRAINT share_content_object CHECK (jsonb_typeof(shared_content) = 'object'
      AND octet_length(shared_content::text) <= 2000000),
  reason text CHECK (char_length(reason) BETWEEN 1 AND 500)
    CONSTRAINT share_reason_text CHECK (reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  opened_at timestamptz NOT NULL DEFAULT now(),
  opened_by uuid,
  decided_at timestamptz,
  decided_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  UNIQUE (tenant_id, id),
  CONSTRAINT share_sections_asked CHECK (sections <@ asked_sections),
  CONSTRAINT share_decision CHECK ((status = 'waiting') = (decided_at IS NULL)
    AND (decided_at IS NULL) = (decided_by IS NULL)
    AND (status = 'approved') = (shared_content IS NOT NULL)),
  FOREIGN KEY (tenant_id, connection_id) REFERENCES passport.funder_connection (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, opened_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, decided_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT
);
CREATE INDEX share_newest ON passport.share (tenant_id, opened_at DESC, id);
CREATE INDEX share_connection ON passport.share (tenant_id, connection_id);
SELECT app.enable_tenant_rls('passport.share');
SELECT app.deny_command('passport.share', 'DELETE');
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON passport.share
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE FUNCTION passport.keep_share()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.status <> 'waiting' THEN
    RAISE EXCEPTION 'A share that has been answered does not change.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.status <> 'waiting' THEN
    NEW.decided_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION passport.keep_share() FROM PUBLIC;
CREATE TRIGGER keep_share BEFORE UPDATE ON passport.share
  FOR EACH ROW EXECUTE FUNCTION passport.keep_share();
GRANT SELECT,
      INSERT (tenant_id, connection_id, request_id, purpose, asked_sections, asked_documents,
              closes_on, sections, opened_by, updated_by),
      UPDATE (sections, status, shared_content, reason, decided_at, decided_by, updated_by)
   ON passport.share TO app_api;
GRANT SELECT ON passport.share TO app_worker;

-- Who went in a share, as they were that day.
CREATE TABLE passport.share_person (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  share_id uuid NOT NULL,
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 999),
  person_id uuid NOT NULL,
  name text CHECK (char_length(name) BETWEEN 1 AND 250)
    CONSTRAINT share_person_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  role text NOT NULL CHECK (char_length(role) BETWEEN 1 AND 100)
    CONSTRAINT share_person_role_text CHECK (role !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  is_trustee boolean NOT NULL,
  is_main_contact boolean NOT NULL,
  is_signatory boolean NOT NULL,
  started_on date,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, share_id, position),
  FOREIGN KEY (tenant_id, share_id) REFERENCES passport.share (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT
);
CREATE INDEX share_person_person ON passport.share_person (tenant_id, person_id);
SELECT app.enable_tenant_rls('passport.share_person');
SELECT app.deny_command('passport.share_person', 'DELETE');
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id ON passport.share_person
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
CREATE TRIGGER keep_name BEFORE UPDATE OF name ON passport.share_person
  FOR EACH ROW EXECUTE FUNCTION passport.keep_name();
GRANT SELECT,
      INSERT (tenant_id, share_id, position, person_id, name, role, is_trustee, is_main_contact,
              is_signatory, started_on),
      UPDATE (person_id)
   ON passport.share_person TO app_api;
GRANT SELECT, UPDATE (name) ON passport.share_person TO app_worker;

-- What answers each document asked for, by its place in the request: one
-- of the organisation's, or that it does not hold one. The version, and
-- the title and last day the funder was told, are fixed with the decision.
CREATE TABLE passport.share_document (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  share_id uuid NOT NULL,
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 29),
  document_id uuid,
  version_id uuid,
  title text CHECK (char_length(title) BETWEEN 1 AND 200)
    CONSTRAINT share_document_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  expires_on date,
  not_held boolean NOT NULL DEFAULT false,
  delivered_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, share_id, position),
  CONSTRAINT share_document_answer CHECK (NOT (not_held AND document_id IS NOT NULL)
    AND (version_id IS NULL) = (title IS NULL)
    AND (version_id IS NULL OR document_id IS NOT NULL)
    AND (expires_on IS NULL OR version_id IS NOT NULL)
    AND (delivered_at IS NULL OR version_id IS NOT NULL)),
  FOREIGN KEY (tenant_id, share_id) REFERENCES passport.share (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, document_id) REFERENCES passport.document (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, version_id) REFERENCES passport.document_version (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT
);
CREATE INDEX share_document_document ON passport.share_document (tenant_id, document_id);
CREATE INDEX share_document_version ON passport.share_document (tenant_id, version_id);
SELECT app.enable_tenant_rls('passport.share_document');
SELECT app.deny_command('passport.share_document', 'DELETE');

-- The people and documents of a share are chosen while it waits. After
-- that only a delivery and, above, an erased name are written.
CREATE FUNCTION passport.keep_share_part()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  waiting boolean;
BEGIN
  SELECT s.status = 'waiting' INTO waiting FROM passport.share s
   WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.share_id;
  IF waiting IS FALSE THEN
    RAISE EXCEPTION 'A share that has been answered does not change.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION passport.keep_share_part() FROM PUBLIC;
CREATE TRIGGER keep_share_part BEFORE INSERT ON passport.share_person
  FOR EACH ROW EXECUTE FUNCTION passport.keep_share_part();
CREATE TRIGGER keep_share_part
  BEFORE INSERT OR UPDATE OF document_id, version_id, title, expires_on, not_held
  ON passport.share_document
  FOR EACH ROW EXECUTE FUNCTION passport.keep_share_part();
GRANT SELECT,
      INSERT (tenant_id, share_id, position, document_id, version_id, title, expires_on, not_held),
      UPDATE (document_id, version_id, title, expires_on, not_held)
   ON passport.share_document TO app_api;
GRANT SELECT ON passport.share_document TO app_worker;

SELECT pgboss.create_queue('passport.document_copy.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('passport.document_copy',
  '{"policy": "standard", "deadLetter": "passport.document_copy.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('passport.document_copy.dead', 'tenant'), ('passport.document_copy', 'tenant');

-- The four functions that cross.

-- Opens the request a code names, once, in the calling organisation's own
-- transaction, so a failure after it leaves the code good. No row for a
-- code that is wrong, used or past, or a request of the caller's own.
CREATE FUNCTION passport.open_request(token_hash bytea)
  RETURNS TABLE (request_id uuid, funder_tenant_id uuid, funder_name text, purpose text,
                 sections text[], documents jsonb, closes_on date)
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  caller CONSTANT uuid := app.current_tenant_id();
BEGIN
  IF caller IS NULL OR open_request.token_hash IS NULL THEN
    RETURN;
  END IF;
  PERFORM FROM app.tenant t JOIN app.tenant_module m ON m.tenant_id = t.id
   WHERE t.id = caller AND t.status = 'active' AND m.module = 'passport' AND m.enabled;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  RETURN QUERY
    UPDATE passport.profile_request r
       SET opened_at = pg_catalog.now(), token_hash = NULL, token_expires_at = NULL
      FROM app.tenant t JOIN app.tenant_module m ON m.tenant_id = t.id
     WHERE r.token_hash = open_request.token_hash
       AND r.tenant_id <> caller AND r.status = 'open' AND r.opened_at IS NULL
       AND r.token_expires_at > pg_catalog.now()
       AND r.closes_on >= current_date
       AND t.id = r.tenant_id AND t.status = 'active'
       AND m.module = 'passport' AND m.enabled
    RETURNING r.id, r.tenant_id, t.name, r.purpose, r.sections, r.documents, r.closes_on;
END
$function$;
GRANT USAGE ON SCHEMA app, passport TO owner_passport_open_request;
GRANT EXECUTE ON FUNCTION app.current_tenant_id() TO owner_passport_open_request;
GRANT SELECT (id, name, status) ON app.tenant TO owner_passport_open_request;
GRANT SELECT (tenant_id, module, enabled) ON app.tenant_module TO owner_passport_open_request;
CREATE POLICY open_request_select ON app.tenant FOR SELECT TO owner_passport_open_request USING (status = 'active');
CREATE POLICY open_request_select ON app.tenant_module FOR SELECT TO owner_passport_open_request
  USING (module = 'passport' AND enabled);
GRANT SELECT (tenant_id, id, purpose, sections, documents, closes_on, token_hash, token_expires_at,
              status, opened_at),
      UPDATE (opened_at, token_hash, token_expires_at)
   ON passport.profile_request TO owner_passport_open_request;
CREATE POLICY open_request_select ON passport.profile_request FOR SELECT
  TO owner_passport_open_request USING (status = 'open');
CREATE POLICY open_request_update ON passport.profile_request FOR UPDATE
  TO owner_passport_open_request USING (status = 'open' AND token_hash IS NOT NULL)
  WITH CHECK (status = 'open' AND token_hash IS NULL AND opened_at IS NOT NULL);
REVOKE ALL ON FUNCTION passport.open_request(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION passport.open_request(bytea) TO app_api;
GRANT CREATE ON SCHEMA passport TO owner_passport_open_request;
ALTER FUNCTION passport.open_request(bytea) OWNER TO owner_passport_open_request;
REVOKE CREATE ON SCHEMA passport FROM owner_passport_open_request;

-- Tells the funder how a share of the calling organisation's was answered:
-- an approved one gives the funder its own copy, a refused one gives
-- nothing. False when the funder's request is no longer open, and then
-- nothing is written.
CREATE FUNCTION passport.deliver_share(share_id uuid)
  RETURNS boolean
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  caller CONSTANT uuid := app.current_tenant_id();
  answer record;
  received CONSTANT uuid := pg_catalog.gen_random_uuid();
BEGIN
  SELECT s.id, s.request_id, s.status, s.sections, s.shared_content, c.funder_tenant_id
    INTO answer
    FROM passport.share s
    JOIN passport.funder_connection c ON c.tenant_id = s.tenant_id AND c.id = s.connection_id
   WHERE s.tenant_id = caller AND s.id = deliver_share.share_id
     AND s.status IN ('approved', 'refused')
     AND (s.status = 'refused' OR c.stopped_at IS NULL);
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  -- Both workspaces: the organisation's own, and the one whose request this answers.
  IF (SELECT pg_catalog.count(*) FROM app.tenant t JOIN app.tenant_module m ON m.tenant_id = t.id
       WHERE t.id IN (caller, answer.funder_tenant_id) AND t.status = 'active'
         AND m.module = 'passport' AND m.enabled) <> 2 THEN
    RETURN false;
  END IF;
  UPDATE passport.profile_request r
     SET status = CASE answer.status WHEN 'approved' THEN 'received' ELSE 'refused' END,
         answered_at = pg_catalog.now()
   WHERE r.id = answer.request_id AND r.tenant_id = answer.funder_tenant_id
     AND r.status = 'open' AND r.opened_at IS NOT NULL
     AND r.closes_on >= current_date;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF answer.status = 'refused' THEN
    RETURN true;
  END IF;
  INSERT INTO passport.received_profile (tenant_id, id, request_id, source_tenant_id, sections,
                                         shared_content)
    VALUES (answer.funder_tenant_id, received, answer.request_id, caller, answer.sections,
            answer.shared_content);
  INSERT INTO passport.received_person (tenant_id, received_id, position, name, role, is_trustee,
                                        is_main_contact, is_signatory, started_on)
    SELECT answer.funder_tenant_id, received, p.position, p.name, p.role, p.is_trustee,
           p.is_main_contact, p.is_signatory, p.started_on
      FROM passport.share_person p
     WHERE p.tenant_id = caller AND p.share_id = answer.id;
  INSERT INTO passport.received_document (tenant_id, received_id, position, title, approved_on,
                                          expires_on, not_held, source_document_id)
    SELECT answer.funder_tenant_id, received, d.position, d.title, v.approved_on, d.expires_on,
           d.version_id IS NULL, d.id
      FROM passport.share_document d
      LEFT JOIN passport.document_version v ON v.tenant_id = d.tenant_id AND v.id = d.version_id
     WHERE d.tenant_id = caller AND d.share_id = answer.id;
  RETURN true;
END
$function$;
GRANT USAGE ON SCHEMA app, party, passport TO owner_passport_deliver_share;
-- Its insert runs keep_received_profile(), which asks.
SET LOCAL ROLE owner_party_is_erased;
GRANT EXECUTE ON FUNCTION party.is_erased(uuid, uuid) TO owner_passport_deliver_share;
RESET ROLE;
GRANT EXECUTE ON FUNCTION app.current_tenant_id() TO owner_passport_deliver_share;
GRANT SELECT (id, name, status) ON app.tenant TO owner_passport_deliver_share;
GRANT SELECT (tenant_id, module, enabled) ON app.tenant_module TO owner_passport_deliver_share;
CREATE POLICY deliver_share_select ON app.tenant FOR SELECT TO owner_passport_deliver_share USING (status = 'active');
CREATE POLICY deliver_share_select ON app.tenant_module FOR SELECT TO owner_passport_deliver_share
  USING (module = 'passport' AND enabled);
GRANT SELECT (tenant_id, id, connection_id, request_id, status, sections, shared_content)
   ON passport.share TO owner_passport_deliver_share;
GRANT SELECT (tenant_id, id, funder_tenant_id, stopped_at)
   ON passport.funder_connection TO owner_passport_deliver_share;
GRANT SELECT (tenant_id, share_id, position, name, role, is_trustee, is_main_contact, is_signatory,
              started_on)
   ON passport.share_person TO owner_passport_deliver_share;
GRANT SELECT (tenant_id, id, share_id, position, version_id, title, expires_on)
   ON passport.share_document TO owner_passport_deliver_share;
GRANT SELECT (tenant_id, id, approved_on) ON passport.document_version TO owner_passport_deliver_share;
GRANT SELECT (tenant_id, id, organisation_id, status, opened_at, closes_on),
      UPDATE (status, answered_at)
   ON passport.profile_request TO owner_passport_deliver_share;
GRANT INSERT (tenant_id, id, request_id, source_tenant_id, sections, shared_content)
   ON passport.received_profile TO owner_passport_deliver_share;
GRANT INSERT (tenant_id, received_id, position, name, role, is_trustee, is_main_contact,
              is_signatory, started_on)
   ON passport.received_person TO owner_passport_deliver_share;
GRANT INSERT (tenant_id, received_id, position, title, approved_on, expires_on, not_held,
              source_document_id)
   ON passport.received_document TO owner_passport_deliver_share;
CREATE POLICY deliver_share_select ON passport.profile_request FOR SELECT
  TO owner_passport_deliver_share USING (opened_at IS NOT NULL);
CREATE POLICY deliver_share_update ON passport.profile_request FOR UPDATE
  TO owner_passport_deliver_share USING (status = 'open' AND opened_at IS NOT NULL)
  WITH CHECK (status IN ('received', 'refused'));
CREATE POLICY deliver_share_insert ON passport.received_profile FOR INSERT
  TO owner_passport_deliver_share WITH CHECK (source_tenant_id = app.current_tenant_id());
CREATE POLICY deliver_share_insert ON passport.received_person FOR INSERT
  TO owner_passport_deliver_share WITH CHECK (tenant_id <> app.current_tenant_id());
CREATE POLICY deliver_share_insert ON passport.received_document FOR INSERT
  TO owner_passport_deliver_share WITH CHECK (tenant_id <> app.current_tenant_id());
REVOKE ALL ON FUNCTION passport.deliver_share(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION passport.deliver_share(uuid) TO app_api;
GRANT CREATE ON SCHEMA passport TO owner_passport_deliver_share;
ALTER FUNCTION passport.deliver_share(uuid) OWNER TO owner_passport_deliver_share;
REVOKE CREATE ON SCHEMA passport FROM owner_passport_deliver_share;

-- Makes the funder's own row for one delivered document's file, clean as
-- the original is, and returns the key to store its bytes under. Null when
-- there is nothing to copy: it was copied already, or the original has been
-- withheld or erased since.
CREATE FUNCTION passport.copy_shared_file(document_id uuid)
  RETURNS text
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  caller CONSTANT uuid := app.current_tenant_id();
  original record;
  copy_id CONSTANT uuid := pg_catalog.gen_random_uuid();
  key text;
BEGIN
  SELECT c.funder_tenant_id, s.request_id, f.name, f.content_type, f.size_bytes, f.sha256,
         f.scan_version
    INTO original
    FROM passport.share_document d
    JOIN passport.share s ON s.tenant_id = d.tenant_id AND s.id = d.share_id
    JOIN passport.funder_connection c ON c.tenant_id = s.tenant_id AND c.id = s.connection_id
    JOIN passport.document_version v ON v.tenant_id = d.tenant_id AND v.id = d.version_id
    JOIN app.file f ON f.tenant_id = v.tenant_id AND f.id = v.file_id
   WHERE d.tenant_id = caller AND d.id = copy_shared_file.document_id
     AND d.delivered_at IS NULL AND s.status = 'approved'
     AND f.scan_state = 'clean' AND f.erased_at IS NULL
     FOR UPDATE OF d;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF (SELECT pg_catalog.count(*) FROM app.tenant t JOIN app.tenant_module m ON m.tenant_id = t.id
       WHERE t.id IN (caller, original.funder_tenant_id) AND t.status = 'active'
         AND m.module = 'passport' AND m.enabled) <> 2 THEN
    RETURN NULL;
  END IF;
  key := 'clean/' || original.funder_tenant_id::text || '/' || copy_id::text;
  INSERT INTO app.file (tenant_id, id, name, content_type, size_bytes, created_by)
    SELECT r.tenant_id, copy_id, original.name, original.content_type, original.size_bytes,
           r.created_by
      FROM passport.profile_request r
      JOIN passport.received_profile p ON p.tenant_id = r.tenant_id AND p.request_id = r.id
     WHERE r.tenant_id = original.funder_tenant_id AND r.id = original.request_id
       AND r.status = 'received' AND p.source_tenant_id = caller;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  UPDATE app.file f
     SET scan_state = 'clean', sha256 = original.sha256, storage_key = key,
         scan_version = original.scan_version
   WHERE f.tenant_id = original.funder_tenant_id AND f.id = copy_id;
  UPDATE passport.received_document r SET file_id = copy_id
   WHERE r.tenant_id = original.funder_tenant_id
     AND r.source_document_id = copy_shared_file.document_id AND r.file_id IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The funder''s copy has no place for this document.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  UPDATE passport.share_document d SET delivered_at = pg_catalog.now()
   WHERE d.tenant_id = caller AND d.id = copy_shared_file.document_id;
  RETURN key;
END
$function$;
GRANT USAGE ON SCHEMA app, passport TO owner_passport_copy_shared_file;
GRANT EXECUTE ON FUNCTION app.current_tenant_id() TO owner_passport_copy_shared_file;
GRANT SELECT (id, name, status) ON app.tenant TO owner_passport_copy_shared_file;
GRANT SELECT (tenant_id, module, enabled) ON app.tenant_module TO owner_passport_copy_shared_file;
CREATE POLICY copy_shared_file_select ON app.tenant FOR SELECT TO owner_passport_copy_shared_file USING (status = 'active');
CREATE POLICY copy_shared_file_select ON app.tenant_module FOR SELECT TO owner_passport_copy_shared_file
  USING (module = 'passport' AND enabled);
GRANT SELECT (tenant_id, id, share_id, version_id, delivered_at), UPDATE (delivered_at)
   ON passport.share_document TO owner_passport_copy_shared_file;
GRANT SELECT (tenant_id, id, connection_id, request_id, status)
   ON passport.share TO owner_passport_copy_shared_file;
GRANT SELECT (tenant_id, id, funder_tenant_id)
   ON passport.funder_connection TO owner_passport_copy_shared_file;
GRANT SELECT (tenant_id, id, file_id) ON passport.document_version TO owner_passport_copy_shared_file;
GRANT SELECT (tenant_id, id, status, created_by)
   ON passport.profile_request TO owner_passport_copy_shared_file;
GRANT SELECT (tenant_id, id, request_id, source_tenant_id)
   ON passport.received_profile TO owner_passport_copy_shared_file;
GRANT SELECT (tenant_id, source_document_id, file_id), UPDATE (file_id)
   ON passport.received_document TO owner_passport_copy_shared_file;
GRANT SELECT (tenant_id, id, name, content_type, size_bytes, sha256, scan_state, scan_version,
              linked_at, erased_at),
      INSERT (tenant_id, id, name, content_type, size_bytes, created_by),
      UPDATE (scan_state, sha256, storage_key, scan_version, linked_at)
   ON app.file TO owner_passport_copy_shared_file;
CREATE POLICY copy_shared_file_select ON passport.profile_request FOR SELECT
  TO owner_passport_copy_shared_file USING (status = 'received');
CREATE POLICY copy_shared_file_select ON passport.received_profile FOR SELECT
  TO owner_passport_copy_shared_file USING (source_tenant_id = app.current_tenant_id());
CREATE POLICY copy_shared_file_select ON passport.received_document FOR SELECT
  TO owner_passport_copy_shared_file USING (NOT not_held);
CREATE POLICY copy_shared_file_update ON passport.received_document FOR UPDATE
  TO owner_passport_copy_shared_file USING (NOT not_held AND file_id IS NULL)
  WITH CHECK (file_id IS NOT NULL);
CREATE POLICY copy_shared_file_select ON app.file FOR SELECT
  TO owner_passport_copy_shared_file USING (scan_state IN ('pending', 'clean') AND erased_at IS NULL);
CREATE POLICY copy_shared_file_insert ON app.file FOR INSERT
  TO owner_passport_copy_shared_file WITH CHECK (tenant_id <> app.current_tenant_id());
CREATE POLICY copy_shared_file_update ON app.file FOR UPDATE
  TO owner_passport_copy_shared_file USING (linked_at IS NULL AND erased_at IS NULL)
  WITH CHECK (scan_state = 'clean' AND tenant_id <> app.current_tenant_id());
REVOKE ALL ON FUNCTION passport.copy_shared_file(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION passport.copy_shared_file(uuid) TO app_worker;
GRANT CREATE ON SCHEMA passport TO owner_passport_copy_shared_file;
ALTER FUNCTION passport.copy_shared_file(uuid) OWNER TO owner_passport_copy_shared_file;
REVOKE CREATE ON SCHEMA passport FROM owner_passport_copy_shared_file;

-- Puts a request of the calling funder's, made without a code, in front of
-- the organisation whose profile it follows. False when that organisation
-- has stopped the funder, is no longer there, or already has five of the
-- funder's requests waiting.
CREATE FUNCTION passport.ask_again(request_id uuid)
  RETURNS boolean
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  caller CONSTANT uuid := app.current_tenant_id();
  asked record;
  connection uuid;
BEGIN
  SELECT r.id, r.purpose, r.sections, r.documents, r.closes_on, p.source_tenant_id
    INTO asked
    FROM passport.profile_request r
    JOIN passport.received_profile p ON p.tenant_id = r.tenant_id AND p.id = r.asked_from
   WHERE r.tenant_id = caller AND r.id = ask_again.request_id
     AND r.status = 'open' AND r.opened_at IS NULL AND r.token_hash IS NULL
     AND r.closes_on >= current_date;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF (SELECT pg_catalog.count(*) FROM app.tenant t JOIN app.tenant_module m ON m.tenant_id = t.id
       WHERE t.id IN (caller, asked.source_tenant_id) AND t.status = 'active'
         AND m.module = 'passport' AND m.enabled) <> 2 THEN
    RETURN false;
  END IF;
  SELECT c.id INTO connection
    FROM passport.funder_connection c
   WHERE c.tenant_id = asked.source_tenant_id AND c.funder_tenant_id = caller
     AND c.stopped_at IS NULL;
  IF NOT FOUND
     OR (SELECT pg_catalog.count(*) FROM passport.share s
          WHERE s.tenant_id = asked.source_tenant_id AND s.connection_id = connection
            AND s.status = 'waiting' AND s.closes_on >= current_date) >= 5 THEN
    RETURN false;
  END IF;
  INSERT INTO passport.share (tenant_id, connection_id, request_id, purpose, asked_sections,
                              asked_documents, closes_on, sections)
    VALUES (asked.source_tenant_id, connection, asked.id, asked.purpose, asked.sections,
            asked.documents, asked.closes_on, asked.sections);
  UPDATE passport.profile_request r SET opened_at = pg_catalog.now()
   WHERE r.tenant_id = caller AND r.id = asked.id;
  RETURN true;
END
$function$;
GRANT USAGE ON SCHEMA app, passport TO owner_passport_ask_again;
GRANT EXECUTE ON FUNCTION app.current_tenant_id() TO owner_passport_ask_again;
GRANT SELECT (id, name, status) ON app.tenant TO owner_passport_ask_again;
GRANT SELECT (tenant_id, module, enabled) ON app.tenant_module TO owner_passport_ask_again;
CREATE POLICY ask_again_select ON app.tenant FOR SELECT TO owner_passport_ask_again USING (status = 'active');
CREATE POLICY ask_again_select ON app.tenant_module FOR SELECT TO owner_passport_ask_again
  USING (module = 'passport' AND enabled);
GRANT SELECT (tenant_id, id, purpose, sections, documents, closes_on, status, opened_at, token_hash,
              asked_from),
      UPDATE (opened_at)
   ON passport.profile_request TO owner_passport_ask_again;
GRANT SELECT (tenant_id, id, source_tenant_id)
   ON passport.received_profile TO owner_passport_ask_again;
GRANT SELECT (tenant_id, id, funder_tenant_id, stopped_at)
   ON passport.funder_connection TO owner_passport_ask_again;
GRANT SELECT (tenant_id, connection_id, status, closes_on),
      INSERT (tenant_id, connection_id, request_id, purpose, asked_sections, asked_documents,
              closes_on, sections)
   ON passport.share TO owner_passport_ask_again;
CREATE POLICY ask_again_select ON passport.funder_connection FOR SELECT
  TO owner_passport_ask_again USING (funder_tenant_id = app.current_tenant_id());
CREATE POLICY ask_again_select ON passport.share FOR SELECT
  TO owner_passport_ask_again USING (status = 'waiting');
CREATE POLICY ask_again_insert ON passport.share FOR INSERT
  TO owner_passport_ask_again WITH CHECK (status = 'waiting' AND opened_by IS NULL
    AND tenant_id <> app.current_tenant_id());
REVOKE ALL ON FUNCTION passport.ask_again(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION passport.ask_again(uuid) TO app_api;
GRANT CREATE ON SCHEMA passport TO owner_passport_ask_again;
ALTER FUNCTION passport.ask_again(uuid) OWNER TO owner_passport_ask_again;
REVOKE CREATE ON SCHEMA passport FROM owner_passport_ask_again;
