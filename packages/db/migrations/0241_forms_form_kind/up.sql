-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0241, up: what a standalone form is for. Staff could not tell
-- a feedback survey from a sign-up sheet in the Forms list. Each form now
-- has a kind, chosen when it is made and changed in its settings:
--
--   feedback      feedback on the funder or a funded service
--   survey        a survey or consultation
--   registration  a registration or sign-up, such as for an event
--   enquiry       an enquiry or contact form
--   interest      an expression of interest ahead of a round
--   other         anything else, and every form made before this migration
--
-- A funder may rename each kind (wording keys form_kind.*); the keys are
-- fixed. The kind holds no personal data. app_api may set it when it makes
-- a form and change it later, as it may the form's title.

ALTER TABLE forms.form
  ADD COLUMN kind text NOT NULL DEFAULT 'other'
    CONSTRAINT form_kind CHECK (
      kind IN ('feedback', 'survey', 'registration', 'enquiry', 'interest', 'other')
    );

GRANT INSERT (kind), UPDATE (kind) ON forms.form TO app_api;
