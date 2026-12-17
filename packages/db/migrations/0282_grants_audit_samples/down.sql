-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0282, down: no audit samples. Every sample and the outcomes of
-- its audits are lost.

DROP TABLE grants.audit_sample_grant;
DROP TABLE grants.audit_sample;
