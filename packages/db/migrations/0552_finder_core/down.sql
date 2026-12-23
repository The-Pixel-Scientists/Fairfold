-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0552, down: refuses while any of it is in use (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE finder.setting ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE finder.stage ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE finder.choice ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE finder.fit_question ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE finder.funder ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE finder.fund ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE finder.answer ADD CONSTRAINT rollback_empty CHECK (false);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0552 cannot be rolled back while Bid Manager keeps funders, answers or settings: they would be lost with the tables.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP TABLE finder.answer_version;
DROP TABLE finder.answer;
DROP TABLE finder.fit_check;
DROP TABLE finder.fund;
DROP TABLE finder.funder_contact;
DROP TABLE finder.funder;
DROP TABLE finder.fit_question;
DROP TABLE finder.choice;
DROP TABLE finder.stage;
DROP TABLE finder.setting;
DROP SCHEMA finder;
