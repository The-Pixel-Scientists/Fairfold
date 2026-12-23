// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A party's name for a tool that keeps only its id, such as a payee in
// Payments or a donor in Fund Accounting: an organisation's name, or a
// person's, through the party module's own server.

import { organisationNames, peopleByIds } from '@pixel-scientists/party/server';

import type { TenantTransaction } from '../database.ts';

/** The name of each id that is an organisation or a person of the tenant. */
export async function partyLabels(
  tx: TenantTransaction,
  partyIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const ids = [...new Set(partyIds)];
  const names = new Map(await organisationNames(tx, ids));
  const people = await peopleByIds(
    tx,
    ids.filter((id) => !names.has(id)),
  );
  for (const [id, { name, current }] of people) {
    if (current && name !== null) names.set(id, name);
  }
  return names;
}
