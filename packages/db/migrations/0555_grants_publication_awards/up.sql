-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0555, up: the figures a funder publishes agree with its grants
-- register. The publication job (the 360Giving file, the grant-making note
-- and the annual return figures) and Funding Map's own awards run as
-- app_worker, which could read a decision but not what happened to the
-- award afterwards. So a published award stayed at the amount first
-- decided after a variation changed it, and an award whose offer was taken
-- back was still listed.
--
-- The worker may now read, in its own tenant (row-level security is as it
-- was), only what those reads need: which variation was applied, what it
-- changed the award to and when; and each grant's status with its day.
-- Nobody's words go with either: a variation's reason and who recorded a
-- status stay out of the worker's reach.

GRANT SELECT (tenant_id, id, application_id, status, award_after_minor, settled_at)
   ON grants.variation TO app_worker;
GRANT SELECT (tenant_id, id, application_id, status, effective_on, created_at)
   ON grants.grant_status TO app_worker;
