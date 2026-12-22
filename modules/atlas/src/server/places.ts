// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Putting a grant in a nation or region (ADR 0086), from the codes,
// postcodes and names it gives. Nothing here guesses: a code nobody knows, a
// postcode district that straddles two regions or a name that fits nothing
// exactly comes back with a key, and staff say where it belongs.

import { mapPlaces, regionCodes, widerPlaces, type RegionCode } from '../contracts/index.ts';
import {
  authorities,
  otherAuthorities,
  postcodeAreas,
  postcodeDistricts,
  splitDistricts,
} from './lookup.ts';

const isRegion = (value: string): value is RegionCode =>
  (regionCodes as readonly string[]).includes(value);

const regionOf = (code: string): RegionCode => {
  if (!isRegion(code)) throw new Error(`${code} is not a region.`);
  return code;
};

/** `{E12000001: 'DH DL'}` as `DH` and `DL`, each to its region. */
const spread = (lists: Readonly<Record<string, string>>): ReadonlyMap<string, RegionCode> =>
  new Map(
    Object.entries(lists).flatMap(([region, list]) =>
      list.split(' ').map((item) => [item, regionOf(region)] as const),
    ),
  );

const byAuthority = new Map<string, RegionCode>([
  ...spread(otherAuthorities),
  ...Object.entries(authorities).flatMap(([region, list]) =>
    Object.keys(list).map((code) => [code, regionOf(region)] as const),
  ),
]);
const authorityNames = new Map(Object.values(authorities).flatMap((list) => Object.entries(list)));
const byArea = spread(postcodeAreas);
const byDistrict = spread(postcodeDistricts);
const split = new Set(splitDistricts.split(' '));

const plain = (name: string): string =>
  name
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Names that fit one place exactly: nations, regions and authorities. */
const byName = new Map<string, RegionCode>([
  ...Object.entries(authorities).flatMap(([region, list]) =>
    Object.values(list).map((name) => [plain(name), regionOf(region)] as const),
  ),
  ...Object.entries({ ...mapPlaces, ...widerPlaces }).map(
    ([code, { name }]) => [plain(name), regionOf(code)] as const,
  ),
  ['yorkshire and the humber', 'E12000003'],
  ['yorkshire and humber', 'E12000003'],
  ['east', 'E12000006'],
  ['greater london', 'E12000007'],
  ['england', 'E92000001'],
  ['uk', 'UK'],
  ['united kingdom', 'UK'],
  ['great britain', 'UK'],
]);

const ONS = /^[EKNSW]\d{8}$/;

/** A statistics office code's region, or null for one the lookup does not have. */
export function regionOfCode(code: string): RegionCode | null {
  if (isRegion(code)) return code;
  if (code.startsWith('W')) return 'W92000004';
  if (code.startsWith('S')) return 'S92000003';
  if (code.startsWith('N')) return 'N92000002';
  // K codes are the United Kingdom, Great Britain and England with Wales.
  if (code.startsWith('K')) return 'UK';
  return byAuthority.get(code) ?? null;
}

const POSTCODE = /^([A-Z]{1,2})(\d[A-Z\d]?)(\d[A-Z]{2})?$/;

/** A postcode's region from its area and district, or null where it straddles two or is not one. */
export function regionOfPostcode(postcode: string): RegionCode | null {
  const found = POSTCODE.exec(postcode.toUpperCase().replace(/\s+/g, ''));
  if (found === null) return null;
  const [, area = '', rest = ''] = found;
  const district = `${area}${rest}`;
  // EC1A and SW1A are in the district EC1 and SW1.
  const whole = `${area}${rest.replace(/[A-Z]$/, '')}`;
  if (split.has(whole)) return null;
  return byDistrict.get(district) ?? byDistrict.get(whole) ?? byArea.get(area) ?? null;
}

/** The part of a postcode before the space, which names no address. Null where it is not one. */
export function districtOfPostcode(postcode: string): string | null {
  const [, area = '', rest = '', inward] =
    POSTCODE.exec(postcode.toUpperCase().replace(/\s+/g, '')) ?? [];
  return inward === undefined ? null : `${area}${rest}`;
}

/** What a grant says about one place. Any of it may be missing. */
export interface PlaceGiven {
  readonly name?: string | undefined;
  readonly code?: string | undefined;
  readonly postcode?: string | undefined;
  /** Two letters, as ISO 3166 has them. */
  readonly country?: string | undefined;
}

export interface Placed {
  readonly region: RegionCode | null;
  readonly name: string | null;
  /** What staff place it by where the region is null: a code, or a name in lower case. */
  readonly key: string | null;
}

function placeOne(given: PlaceGiven): Placed {
  const code = given.code?.toUpperCase() ?? '';
  const country = given.country?.toUpperCase() ?? '';
  // An ONS code's own name is used, so one council has one name whoever typed it.
  const name = authorityNames.get(code) ?? given.name ?? null;
  if (country !== '' && country !== 'GB' && country !== 'UK')
    return { region: 'XX', name, key: null };
  const region =
    (ONS.test(code) ? regionOfCode(code) : regionOfPostcode(code)) ??
    regionOfPostcode(given.postcode ?? '') ??
    byName.get(plain(given.name ?? '')) ??
    null;
  if (region !== null) return { region, name, key: null };
  const key = ONS.test(code) ? code : (given.name?.toLowerCase() ?? null);
  return { region: null, name: name ?? (key === null ? null : code), key };
}

const nationOf = (region: RegionCode): string => region.slice(0, 1);

/** Several places as one: a region they share, else the nation, else the whole of the UK. */
export function placeOf(given: readonly PlaceGiven[]): Placed {
  const placed = given.map(placeOne);
  const names = [...new Set(placed.map(({ name }) => name).filter((name) => name !== null))];
  const name = names.length === 0 ? null : names.join(', ').slice(0, 200).trimEnd();
  // One of several nobody can place leaves the whole grant unplaced.
  const lost = placed.find(({ region }) => region === null);
  if (lost !== undefined) return { region: null, name: lost.name ?? name, key: lost.key };
  const regions = [...new Set(placed.map(({ region }) => region))].filter(
    (region) => region !== null,
  );
  const [first] = regions;
  if (first === undefined) return { region: null, name, key: null };
  if (regions.length === 1) return { region: first, name, key: null };
  if (regions.includes('XX')) {
    // Partly at home and partly abroad has no one place on the map.
    return { region: regions.every((region) => region === 'XX') ? 'XX' : 'UK', name, key: null };
  }
  return {
    region: regions.every((region) => nationOf(region) === 'E') ? 'E92000001' : 'UK',
    name,
    key: null,
  };
}
