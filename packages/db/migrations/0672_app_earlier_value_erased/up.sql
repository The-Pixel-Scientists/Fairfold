-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0672, up: no earlier words are kept about somebody already
-- erased (ADR 0027, "erased is final"). The writer of audit events leaves
-- them out, and this refuses any that reach the table another way.

CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE ON app.earlier_value
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('subject_party_id');
