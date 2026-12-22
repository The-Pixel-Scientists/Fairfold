-- SPDX-License-Identifier: AGPL-3.0-or-later

DROP INDEX app.audit_event_occurred_at;

ALTER TABLE app.warehouse_run
  DROP CONSTRAINT warehouse_run_read,
  DROP COLUMN read_through,
  DROP COLUMN read_all,
  DROP COLUMN read_tools;

-- Feeds that sent soon after a change go back to every hour.
ALTER TABLE app.warehouse_feed NO FORCE ROW LEVEL SECURITY;
UPDATE app.warehouse_feed SET schedule = 'hourly' WHERE schedule = 'changes';
ALTER TABLE app.warehouse_feed FORCE ROW LEVEL SECURITY;
ALTER TABLE app.warehouse_feed DROP CONSTRAINT warehouse_feed_schedule;
ALTER TABLE app.warehouse_feed ADD CONSTRAINT warehouse_feed_schedule
  CHECK (schedule IN ('hourly', 'daily', 'paused'));

ALTER TABLE app.warehouse_run NO FORCE ROW LEVEL SECURITY;
ALTER TABLE app.warehouse_run DISABLE TRIGGER keep_warehouse_run;
UPDATE app.warehouse_run SET reason = 'schedule' WHERE reason = 'changes';
ALTER TABLE app.warehouse_run ENABLE TRIGGER keep_warehouse_run;
ALTER TABLE app.warehouse_run FORCE ROW LEVEL SECURITY;
ALTER TABLE app.warehouse_run DROP CONSTRAINT warehouse_run_reason;
ALTER TABLE app.warehouse_run ADD CONSTRAINT warehouse_run_reason
  CHECK (reason IN ('schedule', 'manual'));
