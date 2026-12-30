-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0522, up: an email somebody dropped no longer stands in for the
-- one the mail relay brings (ADR 0110). A file says whatever whoever made it
-- wrote, its Message-ID with the rest, so one kept by hand made the relay's
-- own copy look like a repeat, and that one was not kept. Each email may now
-- be kept once in each way.

ALTER TABLE crm.logged_email
  DROP CONSTRAINT logged_email_tenant_id_message_id_key,
  ADD CONSTRAINT logged_email_tenant_id_message_id_source_key
    UNIQUE (tenant_id, message_id, source);
