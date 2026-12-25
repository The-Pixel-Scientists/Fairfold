-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0474, down: the warehouse role reads no purchase, quote or
-- approval again. No data is lost.

REVOKE SELECT (tenant_id, id, project_id, title, category_key, estimate_minor, needed_by,
               cancelled_at, created_at)
   ON dca.purchase FROM app_warehouse;
REVOKE SELECT (tenant_id, id, purchase_id, supplier_party_id, amount_minor, received_on, valid_until)
   ON dca.quote FROM app_warehouse;
REVOKE SELECT (tenant_id, purchase_id, quote_id, status, settled_at)
   ON dca.purchase_approval FROM app_warehouse;
