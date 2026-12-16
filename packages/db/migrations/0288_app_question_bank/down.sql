-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0288, down: removes the question bank. Forms that name a banked
-- question keep the id in their definitions; it no longer points anywhere.

DROP TABLE app.question_bank;
DROP FUNCTION app.keep_question_bank_shape();
