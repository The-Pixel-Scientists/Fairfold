// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The console's search across tools (ADR 0025), and the one a form uses to
// choose a person or an organisation. Every console role holds its
// permission to search across tools; each provider then narrows by its own permission and scopes,
// the module switch and the caller's audience (S12-16). It is a POST so the
// term stays out of URLs, logs and history, not because it changes anything:
// it is not idempotent, so call() never retries it. A search that returns a
// provider's results writes that provider's read action with the result ids
// only, never the term.

import { defineRoute } from '../../api/route.ts';
import { searchRequestSchema, searchResponseSchema, searchResponseSchemas } from './schemas.ts';

export const searchTerm = defineRoute({
  audience: 'console',
  module: 'platform',
  permission: 'platform.search.use',
  scope: 'tenant',
  method: 'POST',
  path: '/console/search',
  summary: 'Search the tools the caller may use, with the term in the body',
  body: searchRequestSchema,
  responses: { 200: searchResponseSchema },
});

/**
 * People and organisations by name, and nothing from another tool, for a form
 * that chooses one. Whoever may view them can use it, with no need to search
 * across tools (#1192). Otherwise it is the search above.
 */
export const findParty = defineRoute({
  audience: 'console',
  module: 'party',
  permission: 'party.records.read',
  scope: 'tenant',
  method: 'POST',
  path: '/console/party-search',
  summary: 'Search the people and organisations on record, with the term in the body',
  body: searchRequestSchema.pick({ term: true, limit: true }),
  responses: { 200: searchResponseSchemas.staff },
});

export const searchRoutes = { searchTerm, findParty } as const;
