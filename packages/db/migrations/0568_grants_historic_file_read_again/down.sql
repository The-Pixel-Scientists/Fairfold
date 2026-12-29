-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0568, down: the API no longer rewrites a manifest row's words
-- or its grant. A release that reads an unmatched row again must go back
-- first, or sending a manifest again to an import that holds an unmatched
-- row fails. No row is changed: a row put right meanwhile stays matched.

REVOKE UPDATE (file_name, reference, label, document_on, application_id)
   ON grants.historic_file FROM app_api;
