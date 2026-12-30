-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0592, down: a programme has no standard terms. Those written are
-- lost; every agreement keeps its own.

DROP TABLE grants.programme_terms;
