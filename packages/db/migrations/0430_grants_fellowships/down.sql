-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0430, down: no fellowships. Every fellowship's dates, people,
-- reviews and changes are lost; the awards and their payments stay. Every
-- fellowship programme must have become another kind first, or the check at
-- the end refuses.

DROP TABLE grants.fellowship_change;
DROP TABLE grants.fellowship_review;
DROP FUNCTION grants.keep_held_fellowship_review();
DROP FUNCTION grants.refuse_erased_fellow();
DROP TABLE grants.fellowship_person;
DROP TABLE grants.fellowship;

ALTER TABLE grants.programme
  DROP CONSTRAINT programme_kind,
  ADD CONSTRAINT programme_kind CHECK (kind IN ('grant', 'prize', 'challenge'));
