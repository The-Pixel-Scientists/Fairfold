-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0490, up: what was first agreed on a grant, what stands now and
-- what happened, side by side (ADR 0098).
--
-- - grants.grant_dates: the day a grant's work starts and the day it ends, as
--   agreed now, and the days it did start and end once staff record them. A
--   fellowship keeps its agreed days on its own record (migration 0403).
-- - grants.original_terms: the dates, the payments and the budget as they
--   stood when the grantee accepted the agreement or, with no agreement, when
--   the first money moved. Written once. A part nobody recorded is null, and
--   reads as not recorded. The one thing added later is the dates of a grant
--   agreed before Fairfold kept them, by a member who knows them. The award
--   first made is the decision's own amount, which never changes.
-- - grants.report_date_change: each time a report's due date moved, from
--   what, to what, why and by whom. A report's first due date is the one its
--   first change moved it from. Never changed; it goes with its report.
-- - grants.variation gains a kind, 'dates': new start and end dates for the
--   grant, approved as every variation is. The award and payments stay as
--   they are. One variation of the money and one of the dates may wait at the
--   same time, so asking for more time does not hold up a change of award.
--   Because of that, a change of dates restates the award it found when it is
--   applied, and the last variation applied still gives the award.
-- - grants.reminder_email gains moved_to: the due date a report was moved to,
--   when its reminder is about one that moved. Reminders are sent once for a
--   due date, so a report given longer is chased again if it is late again.
--
-- Nothing is filled in here for grants already made. What can be known of
-- their first terms is worked out by the API, and the rest is not recorded.
--
-- Every row is the tenant's own, under row-level security; tenant_id comes
-- from app.current_tenant_id() on insert.

CREATE TABLE grants.grant_dates (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  starts_on date CHECK (starts_on BETWEEN DATE '1900-01-01' AND DATE '2200-12-31'),
  ends_on date CHECK (ends_on BETWEEN DATE '1900-01-01' AND DATE '2200-12-31'),
  started_on date CHECK (started_on BETWEEN DATE '1900-01-01' AND DATE '2200-12-31'),
  ended_on date CHECK (ended_on BETWEEN DATE '1900-01-01' AND DATE '2200-12-31'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT grant_dates_once UNIQUE (tenant_id, application_id),
  CONSTRAINT grant_dates_agreed CHECK (ends_on >= starts_on),
  CONSTRAINT grant_dates_actual CHECK (ended_on >= started_on),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX grant_dates_ends_on ON grants.grant_dates (tenant_id, ends_on);
CREATE INDEX grant_dates_created_by ON grants.grant_dates (tenant_id, created_by);
CREATE INDEX grant_dates_updated_by ON grants.grant_dates (tenant_id, updated_by);
SELECT app.enable_tenant_rls('grants.grant_dates');
SELECT app.deny_command('grants.grant_dates', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.grant_dates
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON grants.grant_dates
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      INSERT (tenant_id, application_id, starts_on, ends_on, started_on, ended_on, created_by,
              updated_by),
      UPDATE (starts_on, ends_on, started_on, ended_on, updated_by)
   ON grants.grant_dates TO app_api;

CREATE TABLE grants.original_terms (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  -- What made these the terms first agreed; 'earlier' is a grant already
  -- under way before Fairfold kept them.
  because text NOT NULL
    CHECK (because IN ('agreement', 'payment', 'variation', 'closeout', 'earlier')),
  fixed_at timestamptz NOT NULL,
  starts_on date CHECK (starts_on BETWEEN DATE '1900-01-01' AND DATE '2200-12-31'),
  ends_on date CHECK (ends_on BETWEEN DATE '1900-01-01' AND DATE '2200-12-31'),
  -- The member who entered the dates afterwards, who or whose colleagues may correct them.
  dates_entered_by uuid,
  -- The schedule: an array of {id, dueOn, amountMinor}. An instalment's id outlives the instalment.
  payments jsonb
    CONSTRAINT original_terms_payments CHECK (
      jsonb_typeof(payments) = 'array' AND jsonb_array_length(payments) <= 60),
  -- The budget: an array of {category, year, quarter, amountMinor}.
  budget jsonb
    CONSTRAINT original_terms_budget CHECK (
      jsonb_typeof(budget) = 'array' AND jsonb_array_length(budget) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT original_terms_once UNIQUE (tenant_id, application_id),
  CONSTRAINT original_terms_dates CHECK (ends_on >= starts_on),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, dates_entered_by)
    REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX original_terms_dates_entered_by
  ON grants.original_terms (tenant_id, dates_entered_by) WHERE dates_entered_by IS NOT NULL;
SELECT app.enable_tenant_rls('grants.original_terms');
SELECT app.deny_command('grants.original_terms', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.original_terms
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();

CREATE FUNCTION grants.keep_original_terms()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF pg_catalog.to_jsonb(NEW) - ARRAY['starts_on', 'ends_on', 'dates_entered_by']
       IS DISTINCT FROM
     pg_catalog.to_jsonb(OLD) - ARRAY['starts_on', 'ends_on', 'dates_entered_by']
     OR NEW.dates_entered_by IS NULL
     OR (OLD.dates_entered_by IS NULL AND pg_catalog.num_nonnulls(OLD.starts_on, OLD.ends_on) > 0)
  THEN
    RAISE EXCEPTION 'What was first agreed never changes.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'original_terms_fixed';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_original_terms BEFORE UPDATE ON grants.original_terms
  FOR EACH ROW EXECUTE FUNCTION grants.keep_original_terms();
GRANT SELECT,
      INSERT (tenant_id, application_id, because, fixed_at, starts_on, ends_on, dates_entered_by,
              payments, budget),
      UPDATE (starts_on, ends_on, dates_entered_by)
   ON grants.original_terms TO app_api;

CREATE TABLE grants.report_date_change (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL,
  due_before date NOT NULL,
  due_after date NOT NULL,
  reason text NOT NULL
    CONSTRAINT report_date_change_reason_length CHECK (char_length(reason) BETWEEN 1 AND 2000)
    CONSTRAINT report_date_change_reason_text CHECK (reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT report_date_change_moves CHECK (due_after <> due_before),
  FOREIGN KEY (tenant_id, report_id)
    REFERENCES grants.progress_report (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX report_date_change_report
  ON grants.report_date_change (tenant_id, report_id, created_at);
CREATE INDEX report_date_change_created_by ON grants.report_date_change (tenant_id, created_by);
SELECT app.enable_tenant_rls('grants.report_date_change');
SELECT app.deny_command('grants.report_date_change', 'UPDATE');
SELECT app.deny_command('grants.report_date_change', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.report_date_change
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
GRANT SELECT,
      INSERT (tenant_id, report_id, due_before, due_after, reason, created_by)
   ON grants.report_date_change TO app_api;

-- A report's due date moves. A period worked out from it is written down
-- first, so a report that is late still covers the time it was for.
GRANT UPDATE (due_on, covers_from, covers_to) ON grants.progress_report TO app_api;
-- The move is kept first, so no due date changes without a reason.
CREATE FUNCTION grants.check_report_moved()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT FROM grants.report_date_change AS c
     WHERE c.tenant_id = NEW.tenant_id AND c.report_id = NEW.id
       AND c.due_before = OLD.due_on AND c.due_after = NEW.due_on
       AND c.created_at = pg_catalog.now()
  ) THEN
    RAISE EXCEPTION 'A report moves with a reason.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'progress_report_move_kept';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_report_moved BEFORE UPDATE ON grants.progress_report
  FOR EACH ROW
  WHEN (OLD.due_on IS DISTINCT FROM NEW.due_on)
  EXECUTE FUNCTION grants.check_report_moved();

ALTER TABLE grants.reminder_email ADD COLUMN moved_to date;
DROP INDEX grants.reminder_email_report_once;
CREATE UNIQUE INDEX reminder_email_report_once
  ON grants.reminder_email (tenant_id, progress_report_id, kind, occurrence, moved_to)
  NULLS NOT DISTINCT WHERE progress_report_id IS NOT NULL;
GRANT INSERT (moved_to) ON grants.reminder_email TO app_worker;
GRANT SELECT (tenant_id, report_id) ON grants.report_date_change TO app_worker;

ALTER TABLE grants.variation
  ADD COLUMN starts_before date,
  ADD COLUMN starts_after date CHECK (starts_after BETWEEN DATE '1900-01-01' AND DATE '2200-12-31'),
  ADD COLUMN ends_before date,
  ADD COLUMN ends_after date CHECK (ends_after BETWEEN DATE '1900-01-01' AND DATE '2200-12-31'),
  DROP CONSTRAINT variation_kind,
  ADD CONSTRAINT variation_kind CHECK (kind IN ('change', 'move', 'writeback', 'dates')),
  DROP CONSTRAINT variation_kind_amount,
  ADD CONSTRAINT variation_kind_amount CHECK (
    (kind NOT IN ('move', 'dates') OR award_after_minor = award_before_minor)
    AND (kind <> 'writeback' OR award_after_minor < award_before_minor)),
  ADD CONSTRAINT variation_dates CHECK (
    CASE WHEN kind = 'dates'
      THEN ends_after IS NOT NULL AND (starts_after IS NULL OR ends_after >= starts_after)
           AND payments = '[]'::jsonb
      ELSE num_nonnulls(starts_before, starts_after, ends_before, ends_after) = 0
    END);
GRANT INSERT (starts_before, starts_after, ends_before, ends_after),
      UPDATE (award_before_minor, award_after_minor)
   ON grants.variation TO app_api;

DROP INDEX grants.variation_one_waiting;
CREATE UNIQUE INDEX variation_one_waiting
  ON grants.variation (tenant_id, application_id, (kind = 'dates')) WHERE status = 'requested';

CREATE OR REPLACE FUNCTION grants.check_variation_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.status <> 'requested' THEN
    RAISE EXCEPTION 'A settled variation does not change.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'variation_settled_fixed';
  END IF;
  IF (NEW.tenant_id, NEW.id, NEW.application_id, NEW.reason, NEW.payments,
      NEW.approval_request_id, NEW.created_at, NEW.created_by, NEW.kind, NEW.starts_before,
      NEW.starts_after, NEW.ends_before, NEW.ends_after)
       IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.application_id, OLD.reason, OLD.payments,
      OLD.approval_request_id, OLD.created_at, OLD.created_by, OLD.kind, OLD.starts_before,
      OLD.starts_after, OLD.ends_before, OLD.ends_after)
     -- Applying new dates restates the award it leaves alone.
     OR ((NEW.award_before_minor, NEW.award_after_minor)
           IS DISTINCT FROM (OLD.award_before_minor, OLD.award_after_minor)
         AND NOT (OLD.kind = 'dates' AND NEW.status = 'applied')) THEN
    RAISE EXCEPTION 'A variation keeps what it asked for.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'variation_fixed';
  END IF;
  -- Settling is the change of status; the database sets when.
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.settled_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
