-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0283, down: no partners on applications. Every partner is lost;
-- the lead organisation of each application stays.

DROP TABLE grants.application_partner;
