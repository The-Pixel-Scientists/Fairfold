-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0289, down: removes linked documents and historic files. A
-- stored historic file's app.file row stays, linked, for the retention
-- sweep to judge.

DROP TABLE grants.historic_file;
DROP FUNCTION grants.link_historic_file();
DROP TABLE grants.historic_import;
DROP TABLE grants.document_link;
DROP TABLE grants.document_host;
DROP INDEX grants.application_external_reference;
ALTER TABLE grants.application DROP COLUMN external_reference;
