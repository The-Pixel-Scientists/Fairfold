-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0240, up: how a tenant groups its console menu.
--
-- Fairfold ships five menu sections by the job a member is doing
-- (defaultSections in packages/domain/src/platform/navigation.ts). A
-- tenant's admin may rename them, reorder them, add sections of its own and
-- move any page between sections. app.tenant.navigation holds that layout:
-- {"sections": [{"key", "name"}], "pages": [{"page", "section"}]}. An empty
-- object is the shipped layout, and a page the layout does not place sits in
-- its default section, so pages added later reach every tenant. The
-- database checks the shape only: an object of at most 8 KiB; the API
-- checks keys, names and placements.
--
-- The layout holds no personal data. app_api writes the platform.tenant
-- config version and the audit event in the same transaction (rules 4 and
-- 10).

ALTER TABLE app.tenant
  ADD COLUMN navigation jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT tenant_navigation CHECK (
      jsonb_typeof(navigation) = 'object' AND octet_length(navigation::text) <= 8192
    );

GRANT UPDATE (navigation) ON app.tenant TO app_api;
