-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0663, up: the history of a mailing, a template, an event, a story
-- and its pictures shows what their words said before (ADR 0141). Those words
-- go with the record.
--
-- A story's words may be about the people in it. Its earlier words, and its
-- pictures', also go once the story is erased (engage.erase_subject()), and
-- once a person is taken off a draft: nothing would link the words to them
-- after that, so an erasure could not find them.

CREATE FUNCTION engage.forget_story_words()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  story CONSTANT uuid :=
    coalesce(pg_catalog.to_jsonb(OLD) ->> 'story_id', OLD.id::text)::uuid;
BEGIN
  DELETE FROM app.earlier_value e
   WHERE e.tenant_id = OLD.tenant_id
     AND (e.entity_id = story
          OR e.entity_id IN (SELECT p.id FROM engage.story_picture p
                              WHERE p.tenant_id = OLD.tenant_id AND p.story_id = story));
  RETURN NULL;
END
$function$;
REVOKE ALL ON FUNCTION engage.forget_story_words() FROM PUBLIC;

CREATE TRIGGER forget_earlier_values AFTER DELETE ON engage.mailing
  FOR EACH ROW EXECUTE FUNCTION app.forget_earlier_values();
CREATE TRIGGER forget_earlier_values AFTER DELETE ON engage.mailing_template
  FOR EACH ROW EXECUTE FUNCTION app.forget_earlier_values();
CREATE TRIGGER forget_earlier_values AFTER DELETE ON engage.event
  FOR EACH ROW EXECUTE FUNCTION app.forget_earlier_values();
CREATE TRIGGER forget_earlier_values AFTER DELETE ON engage.story
  FOR EACH ROW EXECUTE FUNCTION engage.forget_story_words();
CREATE TRIGGER forget_earlier_values AFTER DELETE ON engage.story_picture
  FOR EACH ROW EXECUTE FUNCTION app.forget_earlier_values();
CREATE TRIGGER forget_earlier_values AFTER DELETE ON engage.story_consent
  FOR EACH ROW EXECUTE FUNCTION engage.forget_story_words();
CREATE TRIGGER forget_erased_words AFTER UPDATE ON engage.story
  FOR EACH ROW WHEN (NEW.title = 'erased' AND NEW.body = '')
  EXECUTE FUNCTION engage.forget_story_words();

GRANT DELETE, SELECT (tenant_id, entity_id) ON app.earlier_value TO owner_engage_erase_subject;
