-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0385, up: delegated authority on an approval request (#329,
-- ADR 0053 amendment of 21 December 2026). Until now Governance's rules
-- said who may approve an amount, and no approval asked them.
--
-- A request may now carry `authority`, which the API works out from the
-- organisation's rules when the request is made and the database then
-- holds it to. It holds ids, codes and a count only (ADR 0027):
--
--   { "rules":     [rule id, ...]   the rules in force that covered the amount
--     "approvers": 1 to 9, or null  how many must approve; null when only a
--                                   board holds the authority
--     "roles":     [role code, ...] the roles whose holders may decide
--     "teams":     [team id, ...]   the teams whose members may decide
--     "boards":    [board id, ...]  the boards that hold it, when no role or
--                                   team does }
--
-- With a count, it replaces the step's own count, and only a member who
-- holds one of the roles or is in one of the teams may approve or reject:
-- the insert trigger on decisions checks it, whatever the server does. With
-- no count, the matter is the board's: the step's own count and permission
-- apply, and the screens say whose decision it is. A request without
-- authority, which is every request made before this migration and every
-- one where the organisation has no rule for the action, works as before.
--
-- A rule may ask for up to 9 approvers, so the count's limit widens from 5
-- to 9. The workflow settings still offer 1 to 5 for a step's own count.

ALTER TABLE app.approval_request
  ADD COLUMN authority jsonb CONSTRAINT approval_request_authority_object
    CHECK (authority IS NULL OR pg_catalog.jsonb_typeof(authority) = 'object');

ALTER TABLE app.approval_request
  DROP CONSTRAINT approval_request_required_approvals,
  ADD CONSTRAINT approval_request_required_approvals CHECK (required_approvals BETWEEN 1 AND 9);

-- As migration 0094, and an authority must have the shape above: ids as
-- uuids, role codes as roles write them, no list longer than 50, a count
-- with at least one rule and one role or team, or no count with boards
-- alone. Its count replaces the step's.
CREATE OR REPLACE FUNCTION app.check_approval_request()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  pinned record;
  step jsonb;
  list text;
  item jsonb;
  counted boolean;
  shaped boolean := true;
BEGIN
  IF NOT EXISTS (SELECT FROM app.session_actor() a WHERE a.membership_id = NEW.requested_by) THEN
    RAISE EXCEPTION 'Only the member of this session can ask for an approval.'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'approval_request_actor';
  END IF;
  IF NEW.authority IS NOT NULL THEN
    shaped := (SELECT pg_catalog.array_agg(k ORDER BY k)
                 FROM pg_catalog.jsonb_object_keys(NEW.authority) k)
              = ARRAY['approvers', 'boards', 'roles', 'rules', 'teams']::text[];
    FOREACH list IN ARRAY ARRAY['rules', 'roles', 'teams', 'boards'] LOOP
      EXIT WHEN NOT shaped;
      shaped := pg_catalog.jsonb_typeof(NEW.authority -> list) = 'array'
        AND pg_catalog.jsonb_array_length(NEW.authority -> list) <= 50;
      CONTINUE WHEN NOT shaped;
      FOR item IN SELECT e FROM pg_catalog.jsonb_array_elements(NEW.authority -> list) e LOOP
        shaped := shaped AND pg_catalog.jsonb_typeof(item) = 'string' AND CASE list
          WHEN 'roles' THEN (item #>> '{}') ~ '^[a-z][a-z0-9_]{0,62}$'
          ELSE (item #>> '{}') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        END;
      END LOOP;
    END LOOP;
    IF shaped THEN
      counted := pg_catalog.jsonb_typeof(NEW.authority -> 'approvers') = 'number';
      shaped := CASE
        WHEN counted THEN
          (NEW.authority ->> 'approvers') ~ '^[1-9]$'
          AND pg_catalog.jsonb_array_length(NEW.authority -> 'rules') > 0
          AND pg_catalog.jsonb_array_length(NEW.authority -> 'roles')
              + pg_catalog.jsonb_array_length(NEW.authority -> 'teams') > 0
        WHEN pg_catalog.jsonb_typeof(NEW.authority -> 'approvers') = 'null' THEN
          pg_catalog.jsonb_array_length(NEW.authority -> 'boards') > 0
          AND pg_catalog.jsonb_array_length(NEW.authority -> 'roles') = 0
          AND pg_catalog.jsonb_array_length(NEW.authority -> 'teams') = 0
        ELSE false
      END;
    END IF;
    IF shaped IS NOT TRUE THEN
      RAISE EXCEPTION 'A request''s delegated authority does not have the shape it must.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'approval_request_authority';
    END IF;
  END IF;
  SELECT d.key, v.document INTO pinned
    FROM app.workflow_definition_version v
    JOIN app.workflow_definition d ON d.tenant_id = v.tenant_id AND d.id = v.definition_id
   WHERE v.tenant_id = NEW.tenant_id AND v.id = NEW.definition_version_id
     AND NOT EXISTS (SELECT FROM app.workflow_definition_version l
                      WHERE l.tenant_id = v.tenant_id AND l.definition_id = v.definition_id
                        AND l.version > v.version);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A request pins the latest version of its definition.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'approval_request_latest_version';
  END IF;
  SELECT s INTO step FROM pg_catalog.jsonb_array_elements(pinned.document -> 'approvalSteps') s
   WHERE s ->> 'id' = NEW.step_id;
  IF step IS NULL THEN
    RAISE EXCEPTION 'The pinned version has no such approval step.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'approval_request_step';
  END IF;
  NEW.definition_key := pinned.key;
  NEW.required_approvals := (step ->> 'approvers')::integer;
  IF pg_catalog.jsonb_typeof(NEW.authority -> 'approvers') = 'number' THEN
    NEW.required_approvals := (NEW.authority ->> 'approvers')::integer;
  END IF;
  NEW.status := 'pending';
  NEW.requested_at := pg_catalog.now();
  NEW.updated_at := NEW.requested_at;
  NEW.due_at := NEW.requested_at
    + pg_catalog.make_interval(days => (step ->> 'dueAfterDays')::integer);
  NEW.closed_by := NULL;
  NEW.close_reason := NULL;
  NEW.closed_at := NULL;
  NEW.retain_until := NULL;
  RETURN NEW;
END
$function$;

-- As migration 0095, and a decider must hold the authority the request
-- names: one of its roles, or membership of one of its teams.
CREATE OR REPLACE FUNCTION app.check_approval_decision()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  request app.approval_request;
  audit_days integer;
  decided timestamp;
BEGIN
  IF NOT EXISTS (SELECT FROM app.session_actor() a WHERE a.membership_id = NEW.decided_by) THEN
    RAISE EXCEPTION 'Only the member of this session can decide.'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'approval_decision_actor';
  END IF;
  IF NOT EXISTS (SELECT FROM app.session_actor() a
                  WHERE a.reauthenticated_at >= pg_catalog.now() - interval '5 minutes') THEN
    RAISE EXCEPTION 'A decision needs the member to have signed in again in the last 5 minutes.'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'approval_decision_step_up';
  END IF;
  SELECT r.* INTO request FROM app.approval_request r
   WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.request_id
     FOR UPDATE;
  -- No such request in this tenant: the foreign key refuses it.
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF request.requested_by = NEW.decided_by THEN
    RAISE EXCEPTION 'The member who asked cannot decide the request.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'approval_decision_requester';
  END IF;
  IF request.status <> 'pending' THEN
    RAISE EXCEPTION 'The request is already closed.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'approval_decision_pending';
  END IF;
  IF pg_catalog.jsonb_typeof(request.authority -> 'approvers') = 'number'
     AND NOT EXISTS (
       SELECT FROM app.membership m
        WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.decided_by
          AND m.roles && ARRAY(SELECT pg_catalog.jsonb_array_elements_text(request.authority -> 'roles')))
     AND NOT EXISTS (
       SELECT FROM app.team_member t
        WHERE t.tenant_id = NEW.tenant_id AND t.membership_id = NEW.decided_by
          AND t.removed_at IS NULL
          AND t.team_id::text IN (
            SELECT pg_catalog.jsonb_array_elements_text(request.authority -> 'teams'))) THEN
    RAISE EXCEPTION 'The member does not hold the delegated authority this request needs.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'approval_decision_authority';
  END IF;
  IF EXISTS (SELECT FROM app.approval_decision d
              WHERE d.tenant_id = NEW.tenant_id AND d.request_id = NEW.request_id
                AND d.outcome = 'reject') THEN
    RAISE EXCEPTION 'The request is already rejected.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'approval_decision_rejected';
  END IF;
  IF NEW.outcome = 'approve' AND (SELECT pg_catalog.count(*) FROM app.approval_decision d
                                   WHERE d.tenant_id = NEW.tenant_id
                                     AND d.request_id = NEW.request_id
                                     AND d.outcome = 'approve') >= request.required_approvals THEN
    RAISE EXCEPTION 'The request already has the approvals it needs.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'approval_decision_complete';
  END IF;

  SELECT p.days INTO audit_days
    FROM app.retention_policy p
   WHERE p.tenant_id = NEW.tenant_id AND p.policy = 'audit';
  NEW.decided_at := pg_catalog.now();
  decided := NEW.decided_at AT TIME ZONE 'UTC';
  NEW.retain_until := (GREATEST(
    decided + interval '12 months',
    decided + pg_catalog.make_interval(days => COALESCE(audit_days, 0))
  )) AT TIME ZONE 'UTC';
  RETURN NEW;
END
$function$;

GRANT INSERT (authority) ON app.approval_request TO app_api;
GRANT SELECT (authority) ON app.approval_request TO app_worker;
