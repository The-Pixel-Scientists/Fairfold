-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0215, down: no agreements, conditions, variations or closeouts.
-- A variation's approval request stays in app.approval_request, linked to
-- nothing, as a withdrawn one would.

DROP TABLE grants.closeout;
DROP TABLE grants.variation;
DROP FUNCTION grants.check_variation_change();
DROP TABLE grants.award_condition;
DROP TABLE grants.agreement;
DROP FUNCTION grants.check_agreement_change();
