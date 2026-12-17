-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0309, up: mailing templates and mailings sent later (#189).
--
-- A template is staff's reusable words for a mailing: a name for staff, a
-- subject and a message, under the same rules as a mailing's own. A new
-- mailing copies them; nothing links the two afterwards, so changing a
-- template never changes a mailing. Like a mailing, a template is about
-- no person.
--
-- A mailing may be queued to go out later. send_after is the time it
-- starts; it is set when the mailing leaves draft and never changes after,
-- like the mailing's words. Null sends at once, as before. The worker's
-- job starts at that time; who it goes to is worked out when it is queued,
-- and consent is checked for each person when it is sent, as before.

CREATE TABLE engage.mailing_template (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200)
    CONSTRAINT mailing_template_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  subject text NOT NULL DEFAULT '' CHECK (char_length(subject) BETWEEN 0 AND 200)
    CONSTRAINT mailing_template_subject_text CHECK (subject !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) BETWEEN 0 AND 20000)
    CONSTRAINT mailing_template_body_text CHECK (body !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX mailing_template_name ON engage.mailing_template (tenant_id, lower(name));

SELECT app.enable_tenant_rls('engage.mailing_template');
CREATE TRIGGER set_created_at BEFORE INSERT ON engage.mailing_template
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON engage.mailing_template
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, DELETE,
      INSERT (tenant_id, name, subject, body, created_by, updated_by),
      UPDATE (name, subject, body, updated_by)
   ON engage.mailing_template TO app_api;
GRANT SELECT ON engage.mailing_template TO app_worker;

ALTER TABLE engage.mailing ADD COLUMN send_after timestamptz;
ALTER TABLE engage.mailing ADD CONSTRAINT mailing_send_after
  CHECK (send_after IS NULL OR state <> 'draft');
GRANT UPDATE (send_after) ON engage.mailing TO app_api;

CREATE OR REPLACE FUNCTION engage.check_mailing_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.state <> 'draft' AND (
       (NEW.name, NEW.subject, NEW.body, NEW.audience_kind, NEW.audience_id, NEW.purpose,
        NEW.queued_by, NEW.send_after)
       IS DISTINCT FROM
       (OLD.name, OLD.subject, OLD.body, OLD.audience_kind, OLD.audience_id, OLD.purpose,
        OLD.queued_by, OLD.send_after)) THEN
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
