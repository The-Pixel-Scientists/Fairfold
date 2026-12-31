-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0664, down. A rating given on a confirmed match forgets that
-- signal, which the check before it cannot hold.

ALTER TABLE assure.organisation_rating DROP CONSTRAINT organisation_rating_signals_check;
ALTER TABLE assure.organisation_rating NO FORCE ROW LEVEL SECURITY;
UPDATE assure.organisation_rating SET signals = array_remove(signals, 'screening')
 WHERE 'screening' = ANY (signals);
ALTER TABLE assure.organisation_rating FORCE ROW LEVEL SECURITY;
ALTER TABLE assure.organisation_rating ADD CONSTRAINT organisation_rating_signals_check
  CHECK (signals <@ ARRAY['country', 'size', 'reports']::text[]);
