-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0321, up: a round's flow, drawn in the flow designer
-- (modules/grants/src/contracts/flow/flow.ts), and the moves between stages
-- that wait for sign-off.
--
-- grants.round.flow holds the flow: arrival rules, paths between stages and
-- actions on arrival, with the stages' places on the designer's canvas. Null
-- is a round with no flow, which moves as rounds always have. The database
-- checks the shape only, an object of bounded size; the API checks every
-- stage, question, field, member, team and label it names. It is the round's
-- configuration, versioned with a config_version row and audited (rule 10),
-- and holds no person's data: member ids are staff, as an owner's are.
--
-- grants.stage_move holds a move along a path that needs sign-off, linked to
-- its request in app.approval_request (ADR 0038), as a variation is. One move
-- waits at a time for each application. A settled move keeps what it asked
-- for; only its status, and who settled it, change, once.

ALTER TABLE grants.round
  ADD COLUMN flow jsonb
    CONSTRAINT round_flow CHECK (
      flow IS NULL OR (jsonb_typeof(flow) = 'object' AND octet_length(flow::text) <= 262144)
    );

GRANT UPDATE (flow) ON grants.round TO app_api;

CREATE TABLE grants.stage_move (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  round_id uuid NOT NULL,
  from_stage_id uuid NOT NULL,
  to_stage_id uuid NOT NULL,
  -- The flow path the move was asked along: its id in the round's flow.
  path_id text NOT NULL CONSTRAINT stage_move_path_id CHECK (path_id ~ '^[a-z][a-z0-9_]{1,39}$'),
  status text NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'moved', 'rejected', 'withdrawn', 'superseded')),
  approval_request_id uuid NOT NULL,
  definition_key text NOT NULL DEFAULT 'grants.stage_move'
    CONSTRAINT stage_move_approval_key CHECK (definition_key = 'grants.stage_move'),
  step_id text NOT NULL DEFAULT 'approve_move'
    CONSTRAINT stage_move_approval_step CHECK (step_id = 'approve_move'),
  settled_at timestamptz,
  settled_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, approval_request_id),
  CONSTRAINT stage_move_settled CHECK (
    (status = 'requested') = (settled_at IS NULL) AND (settled_at IS NULL) = (settled_by IS NULL)),
  CONSTRAINT stage_move_somewhere CHECK (from_stage_id <> to_stage_id),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, round_id) REFERENCES grants.round (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, from_stage_id) REFERENCES grants.stage (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, to_stage_id) REFERENCES grants.stage (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, approval_request_id, definition_key, step_id)
    REFERENCES app.approval_request (tenant_id, id, definition_key, step_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, settled_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
-- One move waits at a time for each application.
CREATE UNIQUE INDEX stage_move_one_waiting ON grants.stage_move (tenant_id, application_id)
  WHERE status = 'requested';
CREATE INDEX stage_move_application ON grants.stage_move (tenant_id, application_id, created_at);
CREATE INDEX stage_move_round ON grants.stage_move (tenant_id, round_id);
CREATE INDEX stage_move_from_stage ON grants.stage_move (tenant_id, from_stage_id);
CREATE INDEX stage_move_to_stage ON grants.stage_move (tenant_id, to_stage_id);
CREATE INDEX stage_move_created_by ON grants.stage_move (tenant_id, created_by);
CREATE INDEX stage_move_settled_by ON grants.stage_move (tenant_id, settled_by)
  WHERE settled_by IS NOT NULL;
SELECT app.enable_tenant_rls('grants.stage_move');
SELECT app.deny_command('grants.stage_move', 'DELETE');

CREATE FUNCTION grants.check_stage_move_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.status <> 'requested' THEN
    RAISE EXCEPTION 'A settled move does not change.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'stage_move_settled_fixed';
  END IF;
  IF (NEW.tenant_id, NEW.id, NEW.application_id, NEW.round_id, NEW.from_stage_id,
      NEW.to_stage_id, NEW.path_id, NEW.approval_request_id, NEW.created_at, NEW.created_by)
       IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.application_id, OLD.round_id, OLD.from_stage_id,
      OLD.to_stage_id, OLD.path_id, OLD.approval_request_id, OLD.created_at, OLD.created_by) THEN
    RAISE EXCEPTION 'A move keeps what it asked for.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'stage_move_fixed';
  END IF;
  -- Settling is the change of status; the database sets when.
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.settled_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_stage_move_change BEFORE UPDATE ON grants.stage_move
  FOR EACH ROW EXECUTE FUNCTION grants.check_stage_move_change();

GRANT SELECT,
      INSERT (tenant_id, application_id, round_id, from_stage_id, to_stage_id, path_id,
              approval_request_id, created_by),
      UPDATE (status, settled_at, settled_by)
   ON grants.stage_move TO app_api;
