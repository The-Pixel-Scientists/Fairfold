// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The places a grant is put in (ADR 0086): the nine regions of England and
// the other three nations, each with a tile on the map, and the wider areas
// a grant can cover instead. Codes are the Office for National Statistics',
// but for the last two, which are Fairfold's own.

/** A nation or region with its own tile: its name, a short one,
 * letters for a tile too small for either, and the tile's column and row. */
export const mapPlaces = {
  S92000003: { name: 'Scotland', short: 'Scotland', letters: 'SCO', column: 3, row: 1 },
  N92000002: { name: 'Northern Ireland', short: 'N Ireland', letters: 'NI', column: 1, row: 2 },
  E12000001: { name: 'North East', short: 'North East', letters: 'NE', column: 4, row: 2 },
  E12000002: { name: 'North West', short: 'North West', letters: 'NW', column: 3, row: 3 },
  E12000003: {
    name: 'Yorkshire and The Humber',
    short: 'Yorkshire',
    letters: 'YH',
    column: 4,
    row: 3,
  },
  W92000004: { name: 'Wales', short: 'Wales', letters: 'WAL', column: 2, row: 4 },
  E12000005: { name: 'West Midlands', short: 'W Midlands', letters: 'WM', column: 3, row: 4 },
  E12000004: { name: 'East Midlands', short: 'E Midlands', letters: 'EM', column: 4, row: 4 },
  E12000006: { name: 'East of England', short: 'East', letters: 'EE', column: 5, row: 4 },
  E12000009: { name: 'South West', short: 'South West', letters: 'SW', column: 3, row: 5 },
  E12000008: { name: 'South East', short: 'South East', letters: 'SE', column: 5, row: 5 },
  E12000007: { name: 'London', short: 'London', letters: 'LON', column: 4, row: 5 },
} as const;

/** Areas wider than one tile, which sit beside the map. */
export const widerPlaces = {
  E92000001: { name: 'Across England' },
  UK: { name: 'Across the UK' },
  XX: { name: 'Outside the UK' },
} as const;

export type MapPlace = keyof typeof mapPlaces;
export type RegionCode = MapPlace | keyof typeof widerPlaces;

export const mapPlaceCodes = Object.keys(mapPlaces) as [MapPlace, ...MapPlace[]];
export const regionCodes = [...mapPlaceCodes, ...Object.keys(widerPlaces)] as [
  RegionCode,
  ...RegionCode[],
];

/** What a grant with no place is filed under in a list of places. */
export const PLACE_UNKNOWN = 'unknown' as const;
export const placeUnknownName = 'Place not known';

const names: Readonly<Record<string, { readonly name: string }>> = { ...mapPlaces, ...widerPlaces };

export const regionName = (code: string | null): string =>
  (code === null ? undefined : names[code]?.name) ?? placeUnknownName;
