-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0303, down: no finance reference on a grant.

DROP TABLE grants.finance_reference;
