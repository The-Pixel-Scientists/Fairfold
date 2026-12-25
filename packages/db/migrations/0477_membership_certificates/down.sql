-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0477, down: no certificates. What an organisation's said is lost.

ALTER TABLE membership.setting
  DROP COLUMN certificates,
  DROP COLUMN certificate_words,
  DROP COLUMN certificate_signer;
