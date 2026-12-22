-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0464, down: the warehouse no longer reads Membership.
REVOKE SELECT ON membership.grade, membership.list_item, membership.member,
  membership.application, membership.term, membership.charge, membership.payment,
  membership.booking, membership.activity, membership.review,
  membership.review_member FROM app_warehouse;
REVOKE USAGE ON SCHEMA membership FROM app_warehouse;
