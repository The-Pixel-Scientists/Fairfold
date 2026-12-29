-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0555, down: the worker no longer reads a variation or a grant's
-- status. A release that reads them in the publication job must go back
-- first, or that job fails.

REVOKE SELECT (tenant_id, id, application_id, status, effective_on, created_at)
   ON grants.grant_status FROM app_worker;
REVOKE SELECT (tenant_id, id, application_id, status, award_after_minor, settled_at)
   ON grants.variation FROM app_worker;
