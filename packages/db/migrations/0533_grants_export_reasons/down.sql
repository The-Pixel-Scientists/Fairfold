-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0533, down: the worker reads no list of reasons, as before.

REVOKE SELECT ON grants.decision_reason_setting FROM app_worker;
