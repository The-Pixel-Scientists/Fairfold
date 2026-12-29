// SPDX-License-Identifier: AGPL-3.0-or-later
//
// UK postcodes, as far as saying where a programme funds needs them: an area
// (NE) or a district (NE1, EC1A), and whether a visitor's own postcode is in
// one. Nothing looks a postcode up: only its letters and numbers are read.

const PLACE = /^[A-Z]{1,2}(?:\d[A-Z\d]?)?$/;
const POSTCODE = /^([A-Z]{1,2}\d[A-Z\d]?)(?:\d[A-Z]{2})?$/;

/** The most areas and districts one programme lists. */
export const MAX_AREA_POSTCODES = 200;

/** The part of a UK postcode before the space, from a whole postcode or that part alone; null for anything else. */
export function postcodeDistrict(typed: string): string | null {
  return POSTCODE.exec(typed.toUpperCase().replace(/\s+/gu, ''))?.[1] ?? null;
}

/** Whether what was typed is a postcode area or district, such as NE or DH1. */
export const isPostcodePlace = (place: string) => PLACE.test(place);

/** Each area or district in a list typed with commas, spaces or new lines, once each, in the order typed. */
export function placesTyped(typed: string): string[] {
  return [
    ...new Set(
      typed
        .toUpperCase()
        .split(/[\s,;]+/u)
        .filter((place) => place !== ''),
    ),
  ];
}

/**
 * Whether an outward code is in any of the places. NE takes in every NE
 * district. EC1 takes in EC1A, which is part of it. NE1 does not take in NE10.
 */
export function isInPlaces(outward: string, places: readonly string[]): boolean {
  const area = /^[A-Z]+/.exec(outward)?.[0];
  const district = outward.replace(/(\d)[A-Z]$/, '$1');
  return places.some((place) => place === outward || place === district || place === area);
}
