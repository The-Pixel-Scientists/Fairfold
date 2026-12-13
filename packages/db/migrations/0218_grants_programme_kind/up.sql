-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0218, up: a programme's kind. A grant programme funds
-- applications; a prize names winners, judged by a panel; a staged
-- challenge moves entrants on or out through its stages, scored by panels
-- at each. Every kind uses the same rounds, stages, reviews, decisions and
-- payments; the kind picks the stages a new round starts with and the
-- words people see, both of which a funder can change (wording, migration
-- 0190). Existing programmes are grant programmes.
--
-- app_api may set the kind when it makes a programme and change it later,
-- as it may the programme's title; no other role gains anything.

ALTER TABLE grants.programme
  ADD COLUMN kind text NOT NULL DEFAULT 'grant'
    CONSTRAINT programme_kind CHECK (kind IN ('grant', 'prize', 'challenge'));

GRANT INSERT (kind), UPDATE (kind) ON grants.programme TO app_api;
