-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0474, up: what a project buys goes into the warehouse snapshot
-- beside its costs and contracts (ADR 0016, ADR 0074): each purchase, each
-- quote for one, and which quote was approved.
--
-- app_warehouse may read the named columns and no others. What a purchase is
-- needed for, the note on a quote, the reasons given and the names of staff
-- stay behind. Its rows stay behind row-level security, one tenant at a time.

GRANT SELECT (tenant_id, id, project_id, title, category_key, estimate_minor, needed_by,
              cancelled_at, created_at)
   ON dca.purchase TO app_warehouse;
GRANT SELECT (tenant_id, id, purchase_id, supplier_party_id, amount_minor, received_on, valid_until)
   ON dca.quote TO app_warehouse;
GRANT SELECT (tenant_id, purchase_id, quote_id, status, settled_at)
   ON dca.purchase_approval TO app_warehouse;
