// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The workspace's own announced grants, put in the same places, themes,
// sizes and years as open data so that the two can stand side by side (ADR
// 0086). They come from Grants, never from the open data, and only ever leave
// here added up. A recipient's postcode gives the region and is dropped. Where
// its district is in two regions, or in none we know, staff say which it is.

import { LANGUAGE } from '@pixel-scientists/domain/platform';

import { PLACE_UNKNOWN, type RegionCode, type Unplaced } from '../contracts/index.ts';
import { atlasDb, iso, NEVER, type AtlasDependencies, type OwnGrant, type Tx } from './context.ts';
import { districtOfPostcode, regionOfPostcode } from './places.ts';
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
  // One question for all of them: a large funder has thousands.
  const asked = [...new Set(texts)];
  const found = new Map(asked.map((text) => [text, new Set<string>()]));
  const rows = await tx
    .selectFrom((eb) =>
      eb.fn<{ place: number; theme_id: string }>('atlas.themes_of', [eb.val(asked)]).as('themed'),
    )
    .selectAll()
    .execute();
  for (const { place, theme_id: theme } of rows) found.get(asked[place - 1] ?? '')?.add(theme);
  return found;
}

/** What staff place a grant by where its postcode gives no region: `postcode nf1`. */
const keyOf = (district: string) => `postcode ${district.toLowerCase()}`;

type Placer = (grant: OwnGrant) => {
  place: RegionCode | null;
  district: string | null;
  /** When staff last said where the district belongs. */
  said: Date;
};

/** Puts own grants on the map, by postcode and then by what staff have said. */
async function placer(tx: Tx): Promise<Placer> {
  const rows = await atlasDb(tx)
    .selectFrom('atlas.place_choice')
    .select(['place_key', 'region_code', 'updated_at'])
    .where('place_key', 'like', 'postcode %')
    .execute();
  const choices = new Map(rows.map((row) => [row.place_key, row]));
  return ({ postcode }) => {
    const region = postcode === null ? null : regionOfPostcode(postcode);
    if (postcode === null || region !== null) {
      return { place: region, district: null, said: NEVER };
    }
    const district = districtOfPostcode(postcode);
    const choice = district === null ? undefined : choices.get(keyOf(district));
    return {
      place: (choice?.region_code ?? null) as RegionCode | null,
      district,
      said: choice?.updated_at ?? NEVER,
    };
  };
}

/** Districts of the workspace's own grants that only staff can place, or null where Grants is off. */
export async function ownUnplaced(
  tx: Tx,
  deps: AtlasDependencies,
): Promise<{ places: Unplaced[]; silent: number } | null> {
  const grants = await deps.ownGrants(tx, '1900-01-01', await deps.today(tx));
  if (grants === null) return null;
  const placeOf = await placer(tx);
  const found = new Map<string, Unplaced>();
  let silent = 0;
  for (const grant of grants) {
    const { place, district, said } = placeOf(grant);
    if (district === null) {
      if (place === null) silent += 1;
      continue;
    }
    const key = keyOf(district);
    const before = found.get(key)?.grants ?? 0;
    found.set(key, {
      key,
      name: `Postcodes in ${district}`,
      grants: before + 1,
      place,
      updatedAt: iso(said),
    });
  }
  const places = [...found.values()].sort(
    (a, b) => b.grants - a.grants || a.name.localeCompare(b.name, LANGUAGE, { numeric: true }),
  );
  return { places, silent };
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
  const placeOf = await placer(tx);
  const { place, theme, funder, size } = view.query;
  return grants
    .map((grant) => {
      const counted = grant.currency === view.currency;
      return {
        amountMinor: grant.amountMinor,
        counted,
        place: placeOf(grant).place,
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
