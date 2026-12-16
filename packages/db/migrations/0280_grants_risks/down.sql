-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0280, down: no risk register. Every risk and its reviews are lost.

DROP TABLE grants.risk_review;
DROP TABLE grants.risk;
