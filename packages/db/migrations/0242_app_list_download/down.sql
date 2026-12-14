-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0242, down: no record of list downloads. The audit events
-- (platform.list.downloaded) stay in the audit log.

DROP TABLE app.list_download;
