-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0452, up: Membership feeds the warehouse. app_warehouse reads
-- the columns the membership data contract sends, and the tenant id each
-- table's row-level security checks. Nothing anyone wrote is ever sent: no
-- note, message, plan, activity or directory entry, and no decision's words.
GRANT USAGE ON SCHEMA membership TO app_warehouse;
GRANT SELECT (tenant_id, id, name, who, months, price_minor, development_target, archived_at)
  ON membership.grade TO app_warehouse;
GRANT SELECT (tenant_id, id, name)
  ON membership.list_item TO app_warehouse;
GRANT SELECT (tenant_id, id, person_id, organisation_id, status, grade_id, joined_on,
              ended_on, leaving_reason_id, created_at)
  ON membership.member TO app_warehouse;
GRANT SELECT (tenant_id, id, member_id, kind, grade_id, source, status, created_at, decided_at)
  ON membership.application TO app_warehouse;
GRANT SELECT (tenant_id, id, member_id, grade_id, starts_on, ends_on)
  ON membership.term TO app_warehouse;
GRANT SELECT (tenant_id, id, member_id, kind, amount_minor, currency, due_on, status,
              settled_on, grade_id)
  ON membership.charge TO app_warehouse;
GRANT SELECT (tenant_id, id, charge_id, amount_minor, kind, paid_on)
  ON membership.payment TO app_warehouse;
GRANT SELECT (tenant_id, id, event_id, member_id, status, created_at)
  ON membership.booking TO app_warehouse;
GRANT SELECT (tenant_id, id, member_id, done_on, kind_id, amount)
  ON membership.activity TO app_warehouse;
GRANT SELECT (tenant_id, id, starts_on, ends_on)
  ON membership.review TO app_warehouse;
GRANT SELECT (tenant_id, id, review_id, member_id, status, decided_at)
  ON membership.review_member TO app_warehouse;
