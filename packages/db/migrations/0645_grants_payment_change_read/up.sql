-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- When an instalment last changed (migration 0640) goes with the rest of it
-- to a person who asks for their data (#827). The export job runs as
-- app_worker, which reads this table column by column.

GRANT SELECT (updated_at) ON grants.payment TO app_worker;
