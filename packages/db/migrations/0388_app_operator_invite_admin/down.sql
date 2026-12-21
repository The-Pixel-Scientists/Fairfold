-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0388, down: the operator no longer invites a first
-- administrator again. The worker's earlier rights on both tables stay.

DROP POLICY invitation_revoke_by_operator ON app.invitation;
REVOKE UPDATE (status) ON app.invitation FROM app_worker;
REVOKE SELECT (name) ON app.tenant FROM app_worker;
