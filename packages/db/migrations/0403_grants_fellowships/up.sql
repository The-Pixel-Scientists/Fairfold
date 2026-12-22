-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0403, up: fellowships, a fourth kind of programme (#119).
--
-- People apply to a fellowship as themselves (migration 0290) through the
-- same rounds, stages, reviews and decisions as any programme. Once one is
-- awarded, staff set up the fellowship itself:
--
-- - grants.fellowship: the organisation that hosts the fellow, the dates,
--   how much of a full week it is and the cohort the fellow belongs to. The
--   end date moves only through a change below; first_ends_on keeps the one
--   first agreed.
-- - grants.fellowship_person: supervisors, mentors and others who support
--   the fellow, each a person on the shared record, with a role whose words
--   each funder sets and the days they started and stopped.
-- - grants.fellowship_review: progress reviews, due on a day, then held with
--   an outcome (the funder's own words again) and a note. A review that was
--   held never changes, except that erasing the fellow takes the note away.
-- - grants.fellowship_change: extensions, pauses, returns from a pause and
--   early ends, each with a reason key and the end date before and after.
--   Never changed or removed, so the dates always explain themselves. There
--   is no free text on it: a pause is often for health or family, which this
--   record must not hold.
--
-- The stipend is the award's own payment schedule, so it is paid, varied and
-- reported on as any grant is, and this migration adds no money.
--
-- Every row is the tenant's own, under row-level security; tenant_id comes
-- from app.current_tenant_id() on insert.

ALTER TABLE grants.programme
  DROP CONSTRAINT programme_kind,
  ADD CONSTRAINT programme_kind CHECK (kind IN ('grant', 'prize', 'challenge', 'fellowship'));

CREATE TABLE grants.fellowship (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  host_organisation_id uuid,
  title text NOT NULL DEFAULT '' CHECK (char_length(title) <= 200),
  starts_on date NOT NULL,
  first_ends_on date NOT NULL,
  ends_on date NOT NULL,
  time_percent smallint NOT NULL DEFAULT 100 CHECK (time_percent BETWEEN 1 AND 100),
  cohort text NOT NULL CHECK (char_length(cohort) BETWEEN 1 AND 60),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, application_id),
  CONSTRAINT fellowship_first_dates CHECK (first_ends_on > starts_on),
  CONSTRAINT fellowship_dates CHECK (ends_on >= starts_on),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, host_organisation_id)
    REFERENCES party.organisation (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX fellowship_host ON grants.fellowship (tenant_id, host_organisation_id)
  WHERE host_organisation_id IS NOT NULL;
CREATE INDEX fellowship_ends_on ON grants.fellowship (tenant_id, ends_on);
CREATE INDEX fellowship_created_by ON grants.fellowship (tenant_id, created_by);
CREATE INDEX fellowship_updated_by ON grants.fellowship (tenant_id, updated_by);
SELECT app.enable_tenant_rls('grants.fellowship');
SELECT app.deny_command('grants.fellowship', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.fellowship
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON grants.fellowship
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF host_organisation_id
  ON grants.fellowship
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('host_organisation_id');

GRANT SELECT,
      INSERT (tenant_id, application_id, host_organisation_id, title, starts_on, first_ends_on,
              ends_on, time_percent, cohort, created_by, updated_by),
      UPDATE (host_organisation_id, title, starts_on, first_ends_on, ends_on, time_percent,
              cohort, updated_by)
   ON grants.fellowship TO app_api;
GRANT SELECT ON grants.fellowship TO app_worker;

CREATE TABLE grants.fellowship_person (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fellowship_id uuid NOT NULL,
  person_id uuid NOT NULL,
  role text NOT NULL CHECK (role ~ '^[a-z][a-z0-9_]{0,39}$'),
  starts_on date NOT NULL,
  ends_on date,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT fellowship_person_dates CHECK (ends_on >= starts_on),
  FOREIGN KEY (tenant_id, fellowship_id)
    REFERENCES grants.fellowship (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, person_id)
    REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX fellowship_person_fellowship ON grants.fellowship_person (tenant_id, fellowship_id);
CREATE INDEX fellowship_person_person ON grants.fellowship_person (tenant_id, person_id);
CREATE INDEX fellowship_person_created_by ON grants.fellowship_person (tenant_id, created_by);
CREATE INDEX fellowship_person_updated_by ON grants.fellowship_person (tenant_id, updated_by);
SELECT app.enable_tenant_rls('grants.fellowship_person');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.fellowship_person
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON grants.fellowship_person
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id
  ON grants.fellowship_person
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');

GRANT SELECT, DELETE,
      INSERT (tenant_id, fellowship_id, person_id, role, starts_on, ends_on, created_by,
              updated_by),
      UPDATE (person_id, role, starts_on, ends_on, updated_by)
   ON grants.fellowship_person TO app_api;
GRANT SELECT ON grants.fellowship_person TO app_worker;

CREATE TABLE grants.fellowship_review (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fellowship_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  due_on date NOT NULL,
  held_on date,
  outcome text CHECK (outcome ~ '^[a-z][a-z0-9_]{0,39}$'),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 4000),
  recorded_by uuid,
  recorded_at timestamptz,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT fellowship_review_held CHECK (
    (held_on IS NULL) = (outcome IS NULL)
    AND (held_on IS NULL) = (recorded_by IS NULL)
    AND (held_on IS NULL) = (recorded_at IS NULL)
    AND (held_on IS NOT NULL OR note = '')),
  FOREIGN KEY (tenant_id, fellowship_id)
    REFERENCES grants.fellowship (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, recorded_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX fellowship_review_fellowship
  ON grants.fellowship_review (tenant_id, fellowship_id, due_on);
CREATE INDEX fellowship_review_due ON grants.fellowship_review (tenant_id, due_on)
  WHERE held_on IS NULL;
CREATE INDEX fellowship_review_recorded_by ON grants.fellowship_review (tenant_id, recorded_by)
  WHERE recorded_by IS NOT NULL;
CREATE INDEX fellowship_review_created_by ON grants.fellowship_review (tenant_id, created_by);
SELECT app.enable_tenant_rls('grants.fellowship_review');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.fellowship_review
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();

-- A review that was held is final. The erasure job may take the note away,
-- and only once the fellow is erased; nothing puts one back.
CREATE FUNCTION grants.keep_held_fellowship_review()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  fellow uuid;
BEGIN
  SELECT a.applicant_person_id INTO fellow
    FROM grants.fellowship f
    JOIN grants.application a ON a.tenant_id = f.tenant_id AND a.id = f.application_id
   WHERE f.tenant_id = OLD.tenant_id AND f.id = OLD.fellowship_id;
  IF TG_OP = 'UPDATE' AND current_user = 'app_worker' THEN
    IF NEW.note = OLD.note OR (NEW.note = '' AND party.is_erased(OLD.tenant_id, fellow)) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'The erasure job only takes the note off an erased fellow''s review.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  -- The fellowship goes with its application, and its reviews with it.
  IF TG_OP = 'DELETE' AND fellow IS NULL THEN
    RETURN OLD;
  END IF;
  IF OLD.held_on IS NOT NULL THEN
    RAISE EXCEPTION 'A review that was held never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_held_fellowship_review BEFORE UPDATE OR DELETE ON grants.fellowship_review
  FOR EACH ROW EXECUTE FUNCTION grants.keep_held_fellowship_review();

-- Nothing more is written about a fellow once they are erased (ADR 0027).
CREATE FUNCTION grants.refuse_erased_fellow()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() THEN
    RAISE EXCEPTION 'A review belongs to the current organisation.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.note <> '' AND EXISTS (
    SELECT 1
      FROM grants.fellowship f
      JOIN grants.application a ON a.tenant_id = f.tenant_id AND a.id = f.application_id
     WHERE f.tenant_id = NEW.tenant_id AND f.id = NEW.fellowship_id
       AND party.is_erased(a.tenant_id, a.applicant_person_id)
  ) THEN
    RAISE EXCEPTION 'Nothing more is written about an erased fellow.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER refuse_erased_fellow BEFORE INSERT OR UPDATE OF note ON grants.fellowship_review
  FOR EACH ROW EXECUTE FUNCTION grants.refuse_erased_fellow();

GRANT SELECT, DELETE,
      INSERT (tenant_id, fellowship_id, title, due_on, created_by),
      UPDATE (title, due_on, held_on, outcome, note, recorded_by, recorded_at)
   ON grants.fellowship_review TO app_api;
GRANT SELECT, UPDATE (note) ON grants.fellowship_review TO app_worker;

CREATE TABLE grants.fellowship_change (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fellowship_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 1),
  kind text NOT NULL CHECK (kind IN ('extension', 'pause', 'return', 'early_end')),
  reason text NOT NULL CHECK (reason ~ '^[a-z][a-z0-9_]{0,39}$'),
  effective_on date NOT NULL,
  expected_back_on date,
  ends_on_before date NOT NULL,
  ends_on_after date NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, fellowship_id, position),
  CONSTRAINT fellowship_change_kind CHECK (
    CASE kind
      WHEN 'extension' THEN ends_on_after > ends_on_before
      WHEN 'pause' THEN ends_on_after = ends_on_before
      WHEN 'return' THEN ends_on_after >= ends_on_before
      ELSE ends_on_after < ends_on_before
    END),
  CONSTRAINT fellowship_change_back CHECK (
    expected_back_on IS NULL OR (kind = 'pause' AND expected_back_on > effective_on)),
  FOREIGN KEY (tenant_id, fellowship_id)
    REFERENCES grants.fellowship (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX fellowship_change_created_by ON grants.fellowship_change (tenant_id, created_by);
SELECT app.enable_tenant_rls('grants.fellowship_change');
SELECT app.deny_command('grants.fellowship_change', 'UPDATE');
SELECT app.deny_command('grants.fellowship_change', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.fellowship_change
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();

GRANT SELECT,
      INSERT (tenant_id, fellowship_id, position, kind, reason, effective_on, expected_back_on,
              ends_on_before, ends_on_after, created_by)
   ON grants.fellowship_change TO app_api;
GRANT SELECT ON grants.fellowship_change TO app_worker;

-- The warehouse feed reads what the grants data contract sends: never a
-- fellowship's title, its people, its reviews or why its dates changed.
GRANT SELECT (tenant_id, id, application_id, host_organisation_id, starts_on, first_ends_on,
              ends_on, time_percent, cohort)
   ON grants.fellowship TO app_warehouse;
