-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0450, down: remove members' events and development, in reverse order. It
-- refuses, before it changes anything, while any of its tables holds a row,
-- as migration 0163's does and for its reasons.

DO $refuse$
DECLARE
  own_table regclass;
BEGIN
  FOREACH own_table IN ARRAY ARRAY[
    'membership.event',
    'membership.event_price',
    'membership.booking',
    'membership.plan',
    'membership.goal',
    'membership.activity',
    'membership.evidence',
    'membership.review',
    'membership.review_member']::regclass[] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT rollback_empty CHECK (false)',
                              own_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0450 cannot be rolled back while membership holds rows: they would be lost with their tables.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP TABLE membership.review_member;
DROP TABLE membership.review;
DROP TABLE membership.evidence;
DROP TABLE membership.activity;
DROP TABLE membership.goal;
DROP TABLE membership.plan;
DROP TABLE membership.booking;
DROP TABLE membership.event_price;
DROP TABLE membership.event;
DROP FUNCTION membership.keep_evidence();
