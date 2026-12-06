-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0145, up: an approval step may state a floor below its shipped
-- count, so an organisation can lower the count as far as the module allows
-- (ADR 0052, which amends ADR 0038).
--
-- Until now a later version of a workflow kept every step with no fewer
-- approvers than the version before, so a count only ever rose. A step's
-- document may now hold minApprovers, a whole number from 1 to its
-- approvers. Where it does, a later version needs at least that many; where
-- it does not, the rule is the old one. A version still cannot add, move or
-- remove a floor, because everything in a step but approvers, remindAfterDays
-- and dueAfterDays must match the version before, and the server still
-- checks every document, the first included, against the module's shipped
-- definition (tenantVersionProblems in packages/domain/src/workflow). So
-- only a module can state a floor, and no workflow without one is weaker.
--
-- Only the trigger function changes. No table, row, grant or policy does,
-- and every stored version stays as it is.

CREATE OR REPLACE FUNCTION app.check_workflow_definition_version()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  actor record;
  previous app.workflow_definition_version;
BEGIN
  SELECT a.reauthenticated_at INTO actor FROM app.session_actor() a
   WHERE a.membership_id = NEW.created_by;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only the member of this session can add a workflow definition version.'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'workflow_definition_version_actor';
  END IF;
  IF NEW.version > 1
     AND (actor.reauthenticated_at >= pg_catalog.now() - interval '5 minutes') IS NOT TRUE THEN
    RAISE EXCEPTION 'A new version needs the member to have signed in again in the last 5 minutes.'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'workflow_definition_version_step_up';
  END IF;
  SELECT v.* INTO previous FROM app.workflow_definition_version v
   WHERE v.tenant_id = NEW.tenant_id AND v.definition_id = NEW.definition_id
   ORDER BY v.version DESC
   LIMIT 1;
  IF NEW.version IS DISTINCT FROM COALESCE(previous.version, 0) + 1 THEN
    RAISE EXCEPTION 'A version must be the next after its definition''s latest version.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'workflow_definition_version_sequence';
  END IF;
  -- The document check refuses a document without a list of steps.
  IF pg_catalog.jsonb_typeof(NEW.document -> 'approvalSteps') IS DISTINCT FROM 'array' THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT FROM pg_catalog.jsonb_array_elements(NEW.document -> 'approvalSteps') s
              WHERE (pg_catalog.jsonb_typeof(s -> 'approvers') = 'number'
                     AND s ->> 'approvers' IN ('1', '2', '3', '4', '5')) IS NOT TRUE) THEN
    RAISE EXCEPTION 'Each approval step needs 1 to 5 approvers.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'workflow_definition_version_approvers';
  END IF;
  -- A floor, where a step states one, is a whole number from 1 to the
  -- step's own count.
  IF EXISTS (SELECT FROM pg_catalog.jsonb_array_elements(NEW.document -> 'approvalSteps') s
              WHERE s ? 'minApprovers'
                AND (pg_catalog.jsonb_typeof(s -> 'minApprovers') = 'number'
                     AND s ->> 'minApprovers' IN ('1', '2', '3', '4', '5')
                     AND (s ->> 'minApprovers')::integer <= (s ->> 'approvers')::integer)
                    IS NOT TRUE) THEN
    RAISE EXCEPTION 'A floor is a whole number from 1 to the step''s approvers.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'workflow_definition_version_floor';
  END IF;
  -- The previous version's floor, which the rule below keeps this version's
  -- too, or its count where it states none.
  IF NEW.version > 1 AND EXISTS (
       SELECT FROM pg_catalog.jsonb_array_elements(previous.document -> 'approvalSteps')
                     WITH ORDINALITY AS o (step, n)
       FULL JOIN pg_catalog.jsonb_array_elements(NEW.document -> 'approvalSteps')
                     WITH ORDINALITY AS s (step, n) USING (n)
       WHERE s.step -> 'id' IS DISTINCT FROM o.step -> 'id'
          OR (s.step ->> 'approvers')::integer
               < CASE WHEN o.step ->> 'minApprovers' IN ('1', '2', '3', '4', '5')
                      THEN (o.step ->> 'minApprovers')::integer
                      ELSE (o.step ->> 'approvers')::integer END) THEN
    RAISE EXCEPTION 'A new version keeps every approval step, in order, with no fewer approvers than its floor.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'workflow_definition_version_weaker';
  END IF;
  IF NEW.version > 1 AND (
       (NEW.document - 'version' - 'approvalSteps')
         IS DISTINCT FROM (previous.document - 'version' - 'approvalSteps')
       OR (SELECT pg_catalog.jsonb_agg(s - 'approvers' - 'remindAfterDays' - 'dueAfterDays' ORDER BY n)
             FROM pg_catalog.jsonb_array_elements(NEW.document -> 'approvalSteps')
                    WITH ORDINALITY AS x (s, n))
         IS DISTINCT FROM
          (SELECT pg_catalog.jsonb_agg(s - 'approvers' - 'remindAfterDays' - 'dueAfterDays' ORDER BY n)
             FROM pg_catalog.jsonb_array_elements(previous.document -> 'approvalSteps')
                    WITH ORDINALITY AS x (s, n))) THEN
    RAISE EXCEPTION 'A new version can change only approver counts and reminder and due days.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'workflow_definition_version_weaker';
  END IF;
  RETURN NEW;
END
$function$;
