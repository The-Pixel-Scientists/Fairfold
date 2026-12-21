-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0385, down: approval requests without delegated authority. The
-- trigger functions go back to migrations 0094 and 0095. A request asking
-- for more than 5 approvals stops the count's old limit coming back.

REVOKE SELECT (authority) ON app.approval_request FROM app_worker;
REVOKE INSERT (authority) ON app.approval_request FROM app_api;

CREATE OR REPLACE FUNCTION app.check_approval_request()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  pinned record;
  step jsonb;
BEGIN
  IF NOT EXISTS (SELECT FROM app.session_actor() a WHERE a.membership_id = NEW.requested_by) THEN
    RAISE EXCEPTION 'Only the member of this session can ask for an approval.'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'approval_request_actor';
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

ALTER TABLE app.approval_request
  DROP CONSTRAINT approval_request_required_approvals,
  ADD CONSTRAINT approval_request_required_approvals CHECK (required_approvals BETWEEN 1 AND 5);
ALTER TABLE app.approval_request DROP COLUMN authority;
