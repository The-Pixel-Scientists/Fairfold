-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0123, up: an upload may be a CSV file, so a member can import
-- records into CRM. A form's file question still takes only ADR
-- 0047's seven types; the domain names each upload's types by its purpose.
-- A job's output keeps migration 0118's rule, JSON or plain text only, so
-- only an upload can be a CSV file. No column, grant or policy changes.

ALTER TABLE app.file
  DROP CONSTRAINT file_content_type_check,
  ADD CONSTRAINT file_content_type_check CHECK (job_output OR content_type IN (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.oasis.opendocument.text',
    'application/vnd.oasis.opendocument.spreadsheet',
    'image/jpeg',
    'image/png',
    'text/csv'));
