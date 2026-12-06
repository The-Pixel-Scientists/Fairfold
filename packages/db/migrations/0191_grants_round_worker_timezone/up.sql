-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0191, up: the worker reads a round's time zone.
--
-- A reminder email says when a draft closes in words (0061). The words were
-- always in UK time, whatever zone the round runs in. The worker now reads
-- the round's own zone to write them. SELECT only, one column; row-level
-- security keeps the read to the job's tenant.

GRANT SELECT (timezone) ON grants.round TO app_worker;
