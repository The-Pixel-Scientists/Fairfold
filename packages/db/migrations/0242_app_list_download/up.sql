-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0242, up: lists downloaded as CSV from the console (issue 174).
--
-- Every register in the console can be downloaded as CSV. The console builds
-- the file from rows the member can already see, and records the download
-- here first, so the audit log (platform.list.downloaded) says who took
-- which list, how many rows and with which filters. A row is never changed
-- or deleted by the application: it is evidence.
--
-- `list` names the register; `filters` holds the options chosen as
-- key=value pairs (ids and codes, never search text, which may be a
-- person's name); `searched` says whether search text narrowed the list.
-- The shapes copy packages/domain/src/platform/lists.ts.

CREATE TABLE app.list_download (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  list text NOT NULL
    CONSTRAINT list_download_list_format CHECK (list ~ '^[a-z][a-z0-9_]{1,47}$'),
  row_count integer NOT NULL
    CONSTRAINT list_download_row_count CHECK (row_count BETWEEN 0 AND 100000),
  filters text[] NOT NULL DEFAULT '{}'
    CONSTRAINT list_download_filters_shape CHECK (
      array_ndims(filters) IS DISTINCT FROM 2
      AND cardinality(filters) <= 12
      AND array_to_string(filters, ',') ~ '^([a-z][a-z0-9_]{0,39}=[A-Za-z0-9_:.-]{1,80}(,[a-z][a-z0-9_]{0,39}=[A-Za-z0-9_:.-]{1,80})*)?$'),
  searched boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('app.list_download');
-- Evidence: no app role changes or deletes a row.
DROP POLICY tenant_update ON app.list_download;
DROP POLICY tenant_delete ON app.list_download;
CREATE POLICY deny_update ON app.list_download AS RESTRICTIVE FOR UPDATE
  TO app_api, app_worker, app_queue, app_auth USING (false);
CREATE POLICY deny_delete ON app.list_download AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);
CREATE INDEX list_download_recent ON app.list_download (tenant_id, created_at DESC);
GRANT SELECT, INSERT (tenant_id, list, row_count, filters, searched, created_by)
   ON app.list_download TO app_api;
-- A subject access request, which the worker answers, includes the
-- member's own downloads.
GRANT SELECT ON app.list_download TO app_worker;
