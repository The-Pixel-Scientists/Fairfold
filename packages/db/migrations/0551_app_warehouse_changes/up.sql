-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0551 (#367, ADR 0085): warehouse feeds that send soon after a
-- change, and runs that read only the tools whose records changed.
--
-- A feed may now run `changes`: within minutes of a record changing, as well
-- as once a day. A run says how far through the audit log it had read and
-- which tools' records it read again, so the next run reads only the tools
-- with an event since. Runs from before this migration say neither, so the
-- first run after it reads every tool.
--
-- The audit log gets an index by time, which finding the events since a run
-- needs, and which the audit log page reads by too. Nothing else about the
-- audit log changes.

ALTER TABLE app.warehouse_feed DROP CONSTRAINT warehouse_feed_schedule;
ALTER TABLE app.warehouse_feed ADD CONSTRAINT warehouse_feed_schedule
  CHECK (schedule IN ('changes', 'hourly', 'daily', 'paused'));

ALTER TABLE app.warehouse_run DROP CONSTRAINT warehouse_run_reason;
ALTER TABLE app.warehouse_run ADD CONSTRAINT warehouse_run_reason
  CHECK (reason IN ('schedule', 'manual', 'changes'));

ALTER TABLE app.warehouse_run
  -- Every audit event up to this time is in what the run read.
  ADD COLUMN read_through timestamptz,
  -- Whether it read every tool, and which tools it read.
  ADD COLUMN read_all boolean,
  ADD COLUMN read_tools text[]
    CONSTRAINT warehouse_run_read_tools
    CHECK (cardinality(read_tools) <= 40 AND array_position(read_tools, NULL) IS NULL),
  ADD CONSTRAINT warehouse_run_read CHECK (
    (read_through IS NULL) = (read_all IS NULL) AND (read_all IS NULL) = (read_tools IS NULL)
    AND (read_through IS NULL OR status <> 'waiting'));

GRANT UPDATE (read_through, read_all, read_tools) ON app.warehouse_run TO app_worker;

CREATE INDEX audit_event_occurred_at ON app.audit_event (tenant_id, occurred_at DESC, id DESC);
