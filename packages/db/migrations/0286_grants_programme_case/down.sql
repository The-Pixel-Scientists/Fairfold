-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0286, down: no case for a programme. Every case is lost; the
-- approval requests they named stay in the approval engine.

DROP TABLE grants.programme_case;
