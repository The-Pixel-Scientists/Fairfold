-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0218, down: programmes lose their kind, and every programme is
-- read as a grant programme again.

REVOKE INSERT (kind), UPDATE (kind) ON grants.programme FROM app_api;
ALTER TABLE grants.programme DROP COLUMN kind;
