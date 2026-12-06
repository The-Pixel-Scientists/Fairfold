-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0191, down: take back the worker's read of a round's time zone.
-- Its earlier rights on the table (0045, 0061 and 0120) stay.

REVOKE SELECT (timezone) ON grants.round FROM app_worker;
