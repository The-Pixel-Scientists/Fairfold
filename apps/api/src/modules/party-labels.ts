// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A party's name for a tool that keeps only its id, such as a payee in
// Payments or a donor in Fund Accounting: an organisation's name, or a
// person's, through the party module's own server.

import { organisationNames, partyNames } from '@pixel-scientists/party/server';

import type { TenantTransaction } from '../database.ts';

/** The name of each id that is an organisation or a person of the tenant. */
export async function partyLabels(
  tx: TenantTransaction,
  partyIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const ids = [...new Set(partyIds)];
  const names = new Map(await organisationNames(tx, ids));
  for (const id of ids) {
    if (names.has(id)) continue;
    const own = (await partyNames.names(tx, id))?.find((name) => name.partyId === id);
    if (own !== undefined) names.set(id, own.name);
  }
  return names;
}
