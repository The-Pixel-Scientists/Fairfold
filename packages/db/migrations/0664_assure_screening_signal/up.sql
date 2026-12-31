-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0664, up: a rating may say that a confirmed sanctions match was
-- flagged when it was given (issue 1083).

ALTER TABLE assure.organisation_rating DROP CONSTRAINT organisation_rating_signals_check;
ALTER TABLE assure.organisation_rating ADD CONSTRAINT organisation_rating_signals_check
  CHECK (signals <@ ARRAY['screening', 'country', 'size', 'reports']::text[]);
