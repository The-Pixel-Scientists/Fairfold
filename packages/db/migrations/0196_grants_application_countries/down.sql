-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0196, down: no countries of work or benefit. The rows cannot
-- come back, so outside development the rollback for this migration is a
-- restore from backup.

DROP TABLE grants.application_country;
