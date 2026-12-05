-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0119, up: crm's import parse job (B17-07) runs as app_worker and
-- checks each organisation row against party's records before the member
-- confirms. party's duplicate check compares the registered postcode with
-- the name, so the worker reads an organisation's postcode. SELECT only, on
-- the one column: row-level security keeps the read to the job's tenant, and
-- the worker still cannot write the table or read the rest of an address.

GRANT SELECT (address_postcode) ON party.organisation TO app_worker;
