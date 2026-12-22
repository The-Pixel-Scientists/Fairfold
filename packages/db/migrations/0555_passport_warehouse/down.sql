-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0555, down: the warehouse no longer reads Organisation Profile.
REVOKE SELECT ON passport.document_kind, passport.document, passport.document_version,
  passport.profile_year, passport.funder_connection, passport.share, passport.share_document,
  passport.profile_request FROM app_warehouse;
REVOKE USAGE ON SCHEMA passport FROM app_warehouse;
