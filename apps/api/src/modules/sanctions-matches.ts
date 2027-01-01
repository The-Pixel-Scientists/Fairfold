// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Payments may tell whoever approves a payment run about a payee and the
// sanctions lists. Due Diligence keeps the matches and the decisions on them;
// Payments reads neither, and is told only how each payee stands.

import { matchCountsOf } from '@pixel-scientists/assure/server';

import type { TenantTransaction } from '../database.ts';
import { switchedOn } from './switched-on.ts';

export async function sanctionsMatches(
  tx: TenantTransaction,
  partyIds: readonly string[],
): Promise<ReadonlyMap<string, 'confirmed' | 'possible'>> {
  if (partyIds.length === 0 || !(await switchedOn(tx, 'assure'))) return new Map();
  const stands = new Map<string, 'confirmed' | 'possible'>();
  for (const [partyId, matches] of await matchCountsOf(tx, partyIds)) {
    if (matches.confirmed > 0) stands.set(partyId, 'confirmed');
    else if (matches.open + matches.needsInformation > 0) stands.set(partyId, 'possible');
  }
  return stands;
}
