-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0382, up: delegated authority that ends.
--
-- A scheme of delegation is usually reviewed each year, and a rule may be
-- given for a set time. governance.delegation_rule.ends_on is the last day
-- a rule holds; null for one with no end. From the day after, the API no
-- longer counts the rule when it answers who may approve, and Governance
-- lists the rules ending within 90 days, or ended, so someone renews or
-- removes them. Existing rules have no end, so nothing changes for them.

ALTER TABLE governance.delegation_rule ADD COLUMN ends_on date;

GRANT INSERT (ends_on), UPDATE (ends_on) ON governance.delegation_rule TO app_api;
