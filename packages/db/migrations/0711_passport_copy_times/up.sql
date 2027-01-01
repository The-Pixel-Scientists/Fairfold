-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0711, up: when somebody in a received profile was last matched to
-- a person on record, so that a match made from an older copy is refused (ADR
-- 0089). And what an extra detail and a bank account said before they were
-- changed (ADR 0141) goes when the detail or the account is removed.

ALTER TABLE passport.received_person ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON passport.received_person
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER forget_earlier_values AFTER DELETE ON passport.extra_detail
  FOR EACH ROW EXECUTE FUNCTION app.forget_earlier_values();
CREATE TRIGGER forget_earlier_values AFTER DELETE ON passport.bank_evidence
  FOR EACH ROW EXECUTE FUNCTION app.forget_earlier_values();
