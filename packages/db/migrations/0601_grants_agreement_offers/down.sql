-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0601, down: an agreement keeps only the terms it has now, as
-- migration 0215 left it. What earlier offers said is lost.

DROP TRIGGER keep_agreement_offer ON grants.agreement;
DROP FUNCTION grants.keep_agreement_offer();
DROP TABLE grants.agreement_offer;
