-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0631, up: a payment run is paid today at the latest.
--
-- The day a run was paid could be a day after today in UTC, so that a funder
-- ahead of UTC could enter their own today. Everybody else could enter
-- tomorrow, which on the last day of a year is next year. The latest day is
-- now today where the funder is. Nothing else in the function changes, and a
-- run already recorded as paid keeps its day.

CREATE OR REPLACE FUNCTION finance.check_payment_run_update()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  actor uuid;
  problem text;
  releasing boolean;
  today date;
BEGIN
  IF (NEW.tenant_id, NEW.id, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'A payment run keeps who made it and when.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_fixed';
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF OLD.status IN ('paid', 'cancelled') THEN
    RAISE EXCEPTION 'A paid or cancelled payment run never changes.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_final';
  END IF;
  -- A release raises the count by one; releasing again makes the file again.
  releasing := NEW.release_count = OLD.release_count + 1;
  IF NOT releasing AND NEW.release_count <> OLD.release_count THEN
    RAISE EXCEPTION 'A release raises the count of releases by one.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_fixed';
  END IF;

  NEW.submitted_at := OLD.submitted_at;
  NEW.released_by := OLD.released_by;
  NEW.released_at := OLD.released_at;
  NEW.release_count := OLD.release_count;
  NEW.paid_by := NULL;
  NEW.paid_at := NULL;
  NEW.cancelled_by := NULL;
  NEW.cancelled_at := NULL;

  IF OLD.status = 'draft' AND NEW.status = 'submitted' AND NOT releasing THEN
    actor := finance.acting_member(false);
    IF actor <> OLD.created_by
       OR NOT EXISTS (SELECT FROM finance.payment_run_item i
                       WHERE i.tenant_id = NEW.tenant_id AND i.run_id = NEW.id)
       OR NOT EXISTS (
         SELECT FROM finance.payment_run_approval l
           JOIN app.approval_request r
             ON r.tenant_id = l.tenant_id AND r.id = l.approval_request_id
          WHERE l.tenant_id = NEW.tenant_id AND l.payment_run_id = NEW.id
            AND r.status = 'pending' AND r.requested_by = OLD.created_by) THEN
      RAISE EXCEPTION 'A run is submitted by whoever made it, with payments in it and its approval asked for.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_submit';
    END IF;
    NEW.submitted_at := pg_catalog.now();
    NEW.file_sha256 := NULL;
    NEW.paid_on := NULL;
  ELSIF OLD.status IN ('submitted', 'released') AND NEW.status = 'released' AND releasing THEN
    actor := finance.acting_member(true);
    problem := finance.payment_run_release_problem(NEW.id);
    IF problem IS NOT NULL THEN
      RAISE EXCEPTION 'This payment run cannot be released yet.'
        USING ERRCODE = 'check_violation', CONSTRAINT = problem;
    END IF;
    IF NEW.file_sha256 IS NULL THEN
      RAISE EXCEPTION 'A release records the hash of its payment file.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_file_hash';
    END IF;
    NEW.released_by := actor;
    NEW.released_at := pg_catalog.now();
    NEW.release_count := OLD.release_count + 1;
    NEW.paid_on := NULL;
  ELSIF OLD.status = 'released' AND NEW.status = 'paid' AND NOT releasing THEN
    actor := finance.acting_member(true);
    SELECT (pg_catalog.now() AT TIME ZONE t.timezone)::date INTO today
      FROM app.tenant t WHERE t.id = NEW.tenant_id;
    IF NEW.paid_on IS NULL OR today IS NULL OR NEW.paid_on > today
       OR NEW.paid_on < (OLD.released_at AT TIME ZONE 'UTC')::date - 1 THEN
      RAISE EXCEPTION 'The date paid is on or after the release and not in the future.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_paid_on';
    END IF;
    NEW.file_sha256 := OLD.file_sha256;
    NEW.paid_by := actor;
    NEW.paid_at := pg_catalog.now();
  ELSIF NEW.status = 'cancelled' AND NOT releasing THEN
    NEW.file_sha256 := OLD.file_sha256;
    NEW.paid_on := NULL;
    NEW.cancelled_by := finance.acting_member(false);
    NEW.cancelled_at := pg_catalog.now();
  ELSE
    RAISE EXCEPTION 'A payment run cannot go from % to %.', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_transition';
  END IF;
  RETURN NEW;
END
$function$;
