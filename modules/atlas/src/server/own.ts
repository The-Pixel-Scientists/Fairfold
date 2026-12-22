// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The workspace's own announced grants, put in the same places, themes,
// sizes and years as open data so that the two can stand side by side (ADR
// 0086). They come from Grants, never from the open data, and only ever leave
// here added up. A recipient's postcode gives the region and is dropped.

import { PLACE_UNKNOWN, type RegionCode } from '../contracts/index.ts';
import { atlasDb, type AtlasDependencies, type Tx } from './context.ts';
import { regionOfPostcode } from './places.ts';
import { sizeOf, yearOf, type View } from './view.ts';

export interface OwnFact {
  readonly amountMinor: number;
  /** Whether the amount is in the workspace's own currency. */
  readonly counted: boolean;
  readonly place: RegionCode | null;
  readonly year: number;
  readonly size: number | null;
  readonly themes: ReadonlySet<string>;
}

/** The ids of the themes whose words each text uses, by text. */
async function themesOf(
  tx: Tx,
  texts: readonly string[],
): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
  const found = new Map<string, Set<string>>();
  for (const text of new Set(texts)) {
    const rows = await atlasDb(tx)
      .selectFrom('atlas.theme as t')
      .select('t.id')
      .where((eb) => eb.fn<boolean>('atlas.uses_theme', [eb.val(text), 't.words']))
      .execute();
    found.set(text, new Set(rows.map(({ id }) => id)));
  }
  return found;
}

/** The workspace's own grants inside a view, or null where Grants is off. */
export async function ownFacts(
  tx: Tx,
  deps: AtlasDependencies,
  view: View,
): Promise<readonly OwnFact[] | null> {
  const grants = await deps.ownGrants(tx, view.firstDay, view.lastDay);
  if (grants === null) return null;
  const themes = await themesOf(
    tx,
    grants.map(({ about }) => about),
  );
  const { place, theme, funder, size } = view.query;
  return grants
    .map((grant) => {
      const counted = grant.currency === view.currency;
      return {
        amountMinor: grant.amountMinor,
        counted,
        place: grant.postcode === null ? null : regionOfPostcode(grant.postcode),
        year: yearOf(grant.awardedOn, view.yearStart),
        size: counted ? sizeOf(grant.amountMinor, view.sizeEdges) : null,
        themes: themes.get(grant.about) ?? new Set<string>(),
      };
    })
    .filter(
      (grant) =>
        (place === undefined || (grant.place ?? PLACE_UNKNOWN) === place) &&
        (theme === undefined || grant.themes.has(theme)) &&
        (size === undefined || grant.size === size) &&
        // Another funder's page has none of the workspace's own.
        (funder === undefined || funder === view.ownFunderId),
    );
}

export function addUp(facts: readonly OwnFact[] | null) {
  const own = facts ?? [];
  return {
    ownGrants: own.length,
    ownAmountMinor: own.reduce(
      (sum, { counted, amountMinor }) => sum + (counted ? amountMinor : 0),
      0,
    ),
  };
}
