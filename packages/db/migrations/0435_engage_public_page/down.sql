-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0435, down: no public page, and no pictures in stories. Dropping
-- the tables would lose what staff chose to show, the awards they kept off
-- the page, and each picture's record, so this refuses, before it changes
-- anything, while there is any. Row-level security hides rows from migrator,
-- but validating a check reads every row whatever the policies. The owner
-- roles stay: the roles script makes and removes roles.

DO $refuse$
BEGIN
  ALTER TABLE engage.public_page ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE engage.unlisted_award ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE engage.story_picture ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE engage.story_consent ADD CONSTRAINT rollback_empty CHECK (NOT covers_pictures);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0435 cannot be rolled back while there is a public page or a picture in a story: both would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP FUNCTION engage.erase_subject(uuid);
DROP FUNCTION engage.public_story_picture(text, uuid, uuid);
DROP FUNCTION engage.public_stories(text, uuid, integer);
DROP FUNCTION engage.public_funding(text, uuid, integer, text, integer);

DROP POLICY public_funding_select ON app.tenant;
DROP POLICY public_funding_select ON app.tenant_module;
DROP POLICY public_funding_select ON grants.decision;
DROP POLICY public_funding_select ON grants.application;
DROP POLICY public_funding_select ON grants.round;
DROP POLICY public_funding_select ON grants.programme;
DROP POLICY public_funding_select ON grants.grant_status;
DROP POLICY public_funding_select ON party.organisation;
DROP POLICY public_funding_select ON party.party;
DROP POLICY public_stories_select ON app.tenant;
DROP POLICY public_stories_select ON app.tenant_module;
DROP POLICY public_stories_select ON party.party;
DROP POLICY public_stories_select ON app.file;
DROP POLICY public_story_picture_select ON app.tenant;
DROP POLICY public_story_picture_select ON app.tenant_module;
DROP POLICY public_story_picture_select ON party.party;
DROP POLICY public_story_picture_select ON app.file;
DROP POLICY public_stories_select ON engage.story;
DROP POLICY public_story_picture_select ON engage.story;
DROP POLICY public_stories_select ON engage.story_consent;
DROP POLICY public_story_picture_select ON engage.story_consent;
REVOKE ALL ON engage.story, engage.story_consent
  FROM owner_engage_public_stories, owner_engage_public_story_picture, owner_engage_erase_subject;
REVOKE USAGE
    ON SCHEMA app, engage, grants, party
  FROM owner_engage_public_funding;
REVOKE USAGE
    ON SCHEMA app, engage, party
  FROM owner_engage_public_stories, owner_engage_public_story_picture,
    owner_engage_erase_subject;
REVOKE EXECUTE
    ON FUNCTION app.current_tenant_id()
  FROM owner_engage_public_funding, owner_engage_public_stories,
    owner_engage_public_story_picture, owner_engage_erase_subject;
REVOKE SELECT (id, slug, name, status, timezone, fiscal_year_start_month)
    ON app.tenant
  FROM owner_engage_public_funding;
REVOKE SELECT (id, slug, status)
    ON app.tenant
  FROM owner_engage_public_stories, owner_engage_public_story_picture;
REVOKE SELECT (tenant_id, module, enabled)
    ON app.tenant_module
  FROM owner_engage_public_funding, owner_engage_public_stories,
    owner_engage_public_story_picture;
REVOKE SELECT (tenant_id, id, application_id, outcome, amount_minor, currency, released_at)
    ON grants.decision
  FROM owner_engage_public_funding;
REVOKE SELECT (tenant_id, id, round_id, organisation_id, applicant_kind)
    ON grants.application
  FROM owner_engage_public_funding;
REVOKE SELECT (tenant_id, id, programme_id, title)
    ON grants.round
  FROM owner_engage_public_funding;
REVOKE SELECT (tenant_id, id, title)
    ON grants.programme
  FROM owner_engage_public_funding;
REVOKE SELECT (tenant_id, id, application_id, status, effective_on, created_at)
    ON grants.grant_status
  FROM owner_engage_public_funding;
REVOKE SELECT (tenant_id, id, name)
    ON party.organisation
  FROM owner_engage_public_funding;
REVOKE SELECT (tenant_id, id, status)
    ON party.party
  FROM owner_engage_public_funding, owner_engage_public_stories,
    owner_engage_public_story_picture, owner_engage_erase_subject;
REVOKE SELECT (tenant_id, id, content_type, scan_state, released_at, erased_at)
    ON app.file
  FROM owner_engage_public_stories;
REVOKE SELECT (tenant_id, id, scan_state, released_at, erased_at, storage_key, content_type,
    size_bytes, sha256)
    ON app.file
  FROM owner_engage_public_story_picture;
REVOKE SELECT (tenant_id, id, released_at), UPDATE (released_at)
    ON app.file
  FROM owner_engage_erase_subject;
REVOKE EXECUTE
    ON FUNCTION app.release_file(uuid)
  FROM owner_engage_erase_subject;

DROP TRIGGER drop_story_pictures ON engage.story;
DROP FUNCTION engage.drop_story_pictures();
DROP TABLE engage.story_picture_person;
DROP TABLE engage.story_picture;
DROP FUNCTION engage.link_file();
DROP FUNCTION engage.check_story_picture();
DROP TABLE engage.unlisted_award;
DROP TABLE engage.public_page;
ALTER TABLE engage.story_consent
  DROP CONSTRAINT rollback_empty,
  DROP CONSTRAINT story_consent_of_story,
  DROP COLUMN covers_pictures;

-- As migration 0220 wrote it.
CREATE OR REPLACE FUNCTION engage.check_story_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.state <> 'draft' AND (NEW.title, NEW.body) IS DISTINCT FROM (OLD.title, OLD.body) THEN
    RAISE EXCEPTION 'A story that has been published never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.state IS DISTINCT FROM OLD.state THEN
    IF NOT ((OLD.state = 'draft' AND NEW.state = 'published')
            OR (OLD.state = 'published' AND NEW.state = 'withdrawn')) THEN
      RAISE EXCEPTION 'A story cannot move from % to %.', OLD.state, NEW.state
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF NEW.state = 'published' THEN
      NEW.published_at := pg_catalog.now();
    ELSE
      NEW.withdrawn_at := pg_catalog.now();
    END IF;
  ELSE
    NEW.published_at := OLD.published_at;
    NEW.withdrawn_at := OLD.withdrawn_at;
  END IF;
  RETURN NEW;
END
$function$;
