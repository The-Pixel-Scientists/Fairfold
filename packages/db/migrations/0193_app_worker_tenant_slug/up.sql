-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0193, up: the worker reads its tenant's address.
--
-- The applicant portal serves every funder from one origin, each under its
-- own address. The emails the worker sends for grants (an outcome, a
-- reminder that a draft is closing, a message waiting) linked to the origin
-- alone, which opens a page that knows no funder. The worker now reads the
-- slug to finish the link. SELECT only, one column, and nothing secret: the
-- slug is in every address the funder's applicants use. Row-level security
-- keeps the read to the job's tenant.

GRANT SELECT (slug) ON app.tenant TO app_worker;
