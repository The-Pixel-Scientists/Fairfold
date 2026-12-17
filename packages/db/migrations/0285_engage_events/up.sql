-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0285, up: events and who came to them (#211).
--
-- engage.event is a convening, workshop, briefing, webinar, visit or other
-- gathering the funder runs or takes part in: a title, a kind (a key whose
-- words each funder sets), the day it starts and, for one over several
-- days, the day it ends, where it is, a description, an optional number of
-- places, and optionally the programme it belongs to and the Forms
-- registration form people sign up with. An event is never deleted once
-- anyone is recorded against it; one that does not go ahead is cancelled,
-- and keeps who had registered.
--
-- engage.event_attendee is one person's part in one event: invited,
-- registered, attended, spoke or did not attend, and the organisation they
-- came for when there is one. A person appears once in an event. Where the
-- row came from is kept: staff, or a submitted response to the event's
-- registration form. Attendance is about the person, so subject access
-- reads it and a merge moves it (ADR 0025); both party keys refuse an
-- erased party.
--
-- Both tables are tenant tables under app.enable_tenant_rls(), with column
-- grants; tenant_id comes from app.current_tenant_id() on insert.

CREATE TABLE engage.event (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200)
    CONSTRAINT event_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  kind text NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_]{0,39}$'),
  starts_on date NOT NULL,
  ends_on date,
  place text NOT NULL DEFAULT '' CHECK (char_length(place) <= 200)
    CONSTRAINT event_place_text CHECK (place = '' OR place !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 5000)
    CONSTRAINT event_description_text CHECK (description !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  capacity integer CHECK (capacity BETWEEN 1 AND 1000000),
  programme_id uuid,
  registration_form_id uuid,
  cancelled_at timestamptz,
  cancelled_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT event_days CHECK (ends_on IS NULL OR ends_on >= starts_on),
  CONSTRAINT event_cancelled CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL)),
  FOREIGN KEY (tenant_id, programme_id) REFERENCES grants.programme (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, registration_form_id) REFERENCES forms.form (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, cancelled_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX event_starts ON engage.event (tenant_id, starts_on DESC, id);
CREATE INDEX event_programme ON engage.event (tenant_id, programme_id)
  WHERE programme_id IS NOT NULL;
CREATE INDEX event_registration_form ON engage.event (tenant_id, registration_form_id)
  WHERE registration_form_id IS NOT NULL;
CREATE INDEX event_created_by ON engage.event (tenant_id, created_by);
CREATE INDEX event_updated_by ON engage.event (tenant_id, updated_by);
CREATE INDEX event_cancelled_by ON engage.event (tenant_id, cancelled_by)
  WHERE cancelled_by IS NOT NULL;
SELECT app.enable_tenant_rls('engage.event');
CREATE TRIGGER set_created_at BEFORE INSERT ON engage.event
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON engage.event
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, DELETE,
      INSERT (tenant_id, title, kind, starts_on, ends_on, place, description, capacity,
              programme_id, registration_form_id, created_by, updated_by),
      UPDATE (title, kind, starts_on, ends_on, place, description, capacity, programme_id,
              registration_form_id, cancelled_at, cancelled_by, updated_by)
   ON engage.event TO app_api;
GRANT SELECT ON engage.event TO app_worker;

CREATE TABLE engage.event_attendee (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL,
  person_id uuid NOT NULL,
  organisation_id uuid,
  status text NOT NULL
    CHECK (status IN ('invited', 'registered', 'attended', 'spoke', 'did_not_attend')),
  source text NOT NULL DEFAULT 'staff' CHECK (source IN ('staff', 'registration_form')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, event_id, person_id),
  FOREIGN KEY (tenant_id, event_id) REFERENCES engage.event (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, organisation_id) REFERENCES party.organisation (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX event_attendee_person ON engage.event_attendee (tenant_id, person_id);
CREATE INDEX event_attendee_organisation ON engage.event_attendee (tenant_id, organisation_id)
  WHERE organisation_id IS NOT NULL;
CREATE INDEX event_attendee_created_by ON engage.event_attendee (tenant_id, created_by);
CREATE INDEX event_attendee_updated_by ON engage.event_attendee (tenant_id, updated_by);
SELECT app.enable_tenant_rls('engage.event_attendee');
CREATE TRIGGER set_created_at BEFORE INSERT ON engage.event_attendee
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON engage.event_attendee
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id, organisation_id
  ON engage.event_attendee
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id', 'organisation_id');
GRANT SELECT, DELETE,
      INSERT (tenant_id, event_id, person_id, organisation_id, status, source, created_by,
              updated_by),
      UPDATE (person_id, organisation_id, status, updated_by)
   ON engage.event_attendee TO app_api;
GRANT SELECT ON engage.event_attendee TO app_worker;
