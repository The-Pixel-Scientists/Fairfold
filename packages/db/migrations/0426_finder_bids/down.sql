-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0426, down: refuses while any of it is in use (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE finder.bid ADD CONSTRAINT rollback_empty CHECK (false);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0426 cannot be rolled back while Bid Manager keeps bids: they would be lost with the tables.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP TABLE finder.bid_approval;
DROP TABLE finder.bid_report;
DROP TABLE finder.bid_file;
DROP TABLE finder.bid_task;
DROP TABLE finder.bid_note;
DROP TABLE finder.budget_line;
DROP TABLE finder.bid_question;
DROP TABLE finder.bid;
DROP FUNCTION finder.link_file();
DROP FUNCTION finder.keep_sent_part();
DROP FUNCTION finder.keep_sent_bid();
ALTER TABLE finder.stage DROP CONSTRAINT stage_kind_key;
REVOKE SELECT (tenant_id, id, name) ON finder.choice, finder.stage, finder.funder FROM app_warehouse;
REVOKE SELECT (tenant_id, id, fund_id, score, ruled_out, decision, created_at)
  ON finder.fit_check FROM app_warehouse;
REVOKE SELECT (tenant_id, id, funder_id, name, currency, smallest_minor, largest_minor, opens_on,
               closes_on, archived_at, created_at)
  ON finder.fund FROM app_warehouse;
