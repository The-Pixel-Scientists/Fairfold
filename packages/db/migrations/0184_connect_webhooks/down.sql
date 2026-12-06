-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0184, down: remove connect's webhooks and delivery log, in
-- reverse order. Dropping them would lose every webhook with its signing
-- secret, so this refuses, before it changes anything, while any of the
-- three tables holds a row. Row-level security hides every tenant's rows
-- from migrator, but validating a check reads every row whatever the
-- policies. Outside development the rollback for this migration is a
-- restore from backup (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE connect.webhook ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE connect.webhook_delivery ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE connect.webhook_attempt ADD CONSTRAINT rollback_empty CHECK (false);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0184 cannot be rolled back while connect holds webhooks or deliveries: they would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP TABLE connect.webhook_attempt;
DROP TABLE connect.webhook_delivery;
DROP TABLE connect.webhook;
DROP FUNCTION connect.keep_webhook();
