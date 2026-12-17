-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0284, up: organisation change requests (#197).
--
-- Once an organisation has applied (it has a snapshot), its contacts no
-- longer change its details from the portal straight away: they ask, and
-- staff approve or decline. party.organisation_change_request keeps each
-- ask: the details proposed, which fields they change, and what staff
-- decided, with a reason the applicant sees when declined. An approval
-- writes the details through the same path as a staff change, so value
-- history records it. One ask per organisation is pending at a time; a
-- request is never deleted.
--
-- The proposed details hold an address, personal for a sole trader, so
-- they are cleared when the organisation is erased: a trigger on
-- party.party clears them as erase_party marks the party erased, and the
-- guard below refuses any other write of details for an erased party.
--
-- Every row is the tenant's own, under row-level security; tenant_id comes
-- from app.current_tenant_id() on insert.

CREATE TABLE party.organisation_change_request (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  proposed jsonb CHECK (proposed IS NULL OR jsonb_typeof(proposed) = 'object'),
  changed_fields text[] NOT NULL
    CHECK (cardinality(changed_fields) BETWEEN 1 AND 20),
  state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'approved', 'declined', 'withdrawn')),
  reason text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 1000),
  requested_by uuid NOT NULL,
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT organisation_change_request_decided
    CHECK ((state = 'pending') = (decided_at IS NULL)
           AND (decided_by IS NULL OR decided_at IS NOT NULL)),
  FOREIGN KEY (tenant_id, organisation_id)
    REFERENCES party.organisation (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, requested_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, decided_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE UNIQUE INDEX organisation_change_request_pending
  ON party.organisation_change_request (tenant_id, organisation_id) WHERE state = 'pending';
CREATE INDEX organisation_change_request_organisation
  ON party.organisation_change_request (tenant_id, organisation_id, created_at DESC);
CREATE INDEX organisation_change_request_state
  ON party.organisation_change_request (tenant_id, state, created_at DESC);
CREATE INDEX organisation_change_request_requested_by
  ON party.organisation_change_request (tenant_id, requested_by);
CREATE INDEX organisation_change_request_decided_by
  ON party.organisation_change_request (tenant_id, decided_by);
SELECT app.enable_tenant_rls('party.organisation_change_request');
SELECT app.deny_command('party.organisation_change_request', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON party.organisation_change_request
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF organisation_id
  ON party.organisation_change_request
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('organisation_id');

-- Details proposed for an erased organisation are never written; clearing
-- them is the one change allowed.
CREATE FUNCTION party.refuse_erased_change_request()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.proposed IS NOT NULL
     AND party.is_erased(app.current_tenant_id(), NEW.organisation_id) THEN
    RAISE EXCEPTION 'An erased party''s data never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER refuse_erased_change_request BEFORE INSERT OR UPDATE
  ON party.organisation_change_request
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_change_request();

-- As erase_party marks an organisation erased, the details proposed for it
-- go. It runs in erase_party's own statement, as erase_party's owner.
CREATE FUNCTION party.clear_erased_change_requests()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  UPDATE party.organisation_change_request r
     SET proposed = NULL
   WHERE r.tenant_id = NEW.tenant_id AND r.organisation_id = NEW.id
     AND r.proposed IS NOT NULL;
  RETURN NULL;
END
$function$;
CREATE TRIGGER clear_erased_change_requests AFTER UPDATE OF status ON party.party
  FOR EACH ROW WHEN (NEW.status = 'erased' AND OLD.status IS DISTINCT FROM 'erased')
  EXECUTE FUNCTION party.clear_erased_change_requests();

GRANT SELECT,
      INSERT (tenant_id, organisation_id, proposed, changed_fields, requested_by),
      UPDATE (state, reason, decided_by, decided_at)
   ON party.organisation_change_request TO app_api;

-- erase_party's owner clears what was proposed (the trigger above runs as it).
GRANT SELECT (tenant_id, organisation_id, proposed), UPDATE (proposed)
   ON party.organisation_change_request TO owner_party_erase_party;
