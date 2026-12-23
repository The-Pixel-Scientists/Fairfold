// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { mapPlaceCodes, mapPlaces } from '../contracts/index.ts';
import {
  authorities,
  otherAuthorities,
  postcodeAreas,
  postcodeDistricts,
  splitDistricts,
} from './lookup.ts';
import { districtOfPostcode, placeOf, regionOfCode, regionOfPostcode } from './places.ts';

describe('the lookup', () => {
  it('has every council once, under a region the map has', () => {
    const codes = [
      ...Object.values(authorities).flatMap((list) => Object.keys(list)),
      ...Object.values(otherAuthorities).flatMap((list) => list.split(' ')),
    ];
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes.every((code) => /^[ENSW]\d{8}$/.test(code))).toBe(true);
    const councils = Object.values(authorities).flatMap((list) => Object.keys(list));
    expect(councils.filter((code) => /^E0[6-9]/.test(code)).length).toBeGreaterThan(290);
    for (const region of Object.keys(authorities)) expect(mapPlaceCodes).toContain(region);
  });

  it('has each postcode area once, and no district both ways', () => {
    const areas = Object.values(postcodeAreas).flatMap((list) => list.split(' '));
    expect(new Set(areas).size).toBe(areas.length);
    // The 121 areas of the United Kingdom; the islands' three are not in it.
    expect(areas.length).toBe(121);
    const districts = Object.values(postcodeDistricts).flatMap((list) => list.split(' '));
    for (const district of splitDistricts.split(' ')) expect(districts).not.toContain(district);
    for (const district of districts) {
      expect(areas, district).toContain(district.replace(/\d.*$/, ''));
    }
  });

  it('gives every place on the map its own tile', () => {
    const tiles = Object.values(mapPlaces).map(
      ({ column, row }) => `${String(column)},${String(row)}`,
    );
    expect(new Set(tiles).size).toBe(tiles.length);
  });
});

describe('regionOfCode', () => {
  it.each([
    ['E08000021', 'E12000001'],
    ['E10000017', 'E12000002'],
    ['W06000015', 'W92000004'],
    ['S12000036', 'S92000003'],
    ['N09000003', 'N92000002'],
    ['K02000001', 'UK'],
    ['E12000007', 'E12000007'],
    ['E05000001', null],
  ])('puts %s in %s', (code, region) => {
    expect(regionOfCode(code)).toBe(region);
  });
});

describe('regionOfPostcode', () => {
  it.each([
    ['NE1 7RU', 'E12000001'],
    ['ec1a 1bb', 'E12000007'],
    ['SW1A 1AA', 'E12000007'],
    ['BT1 5GS', 'N92000002'],
    ['TD15 1AA', 'E12000001'],
    ['TD9 7AA', 'S92000003'],
    ['LS1', 'E12000003'],
    // Straddles two regions, so nobody guesses.
    ['DA1 1AA', null],
    ['ZZ1 1AA', null],
    ['not a postcode', null],
    ['', null],
  ])('puts %s in %s', (postcode, region) => {
    expect(regionOfPostcode(postcode)).toBe(region);
  });
});

describe('placeOf', () => {
  it('uses the code first, and the council its own name', () => {
    expect(placeOf([{ code: 'E08000021', name: 'newcastle' }])).toEqual({
      region: 'E12000001',
      name: 'Newcastle upon Tyne',
      key: null,
    });
  });

  it('takes a postcode for a code, as publishers often give one', () => {
    expect(placeOf([{ code: 'LS1 4AP' }])).toMatchObject({ region: 'E12000003' });
  });

  it('knows a name that fits exactly, and says when it does not', () => {
    expect(placeOf([{ name: 'Yorkshire & Humber' }]).region).toBe('E12000003');
    expect(placeOf([{ name: 'Hartlepool' }]).region).toBe('E12000001');
    expect(placeOf([{ name: 'Harbour Ward' }])).toEqual({
      region: null,
      name: 'Harbour Ward',
      key: 'harbour ward',
    });
    expect(placeOf([{ code: 'E05000001', name: 'A ward' }])).toEqual({
      region: null,
      name: 'A ward',
      key: 'E05000001',
    });
  });

  it('puts another country abroad', () => {
    expect(placeOf([{ name: 'Lagos', country: 'NG' }]).region).toBe('XX');
    expect(placeOf([{ name: 'Leeds', country: 'GB' }]).region).toBe('E12000003');
  });

  it('widens several places to the one that holds them all', () => {
    const [leeds, york, bristol, cardiff] = [
      { name: 'Leeds' },
      { name: 'York' },
      { name: 'Bristol, City of' },
      { name: 'Cardiff' },
    ];
    expect(placeOf([leeds, york])).toEqual({ region: 'E12000003', name: 'Leeds, York', key: null });
    expect(placeOf([leeds, bristol]).region).toBe('E92000001');
    expect(placeOf([leeds, cardiff]).region).toBe('UK');
    expect(placeOf([leeds, { name: 'Lagos', country: 'NG' }]).region).toBe('UK');
    // One nobody can place leaves the grant for staff to place.
    expect(placeOf([leeds, { name: 'Harbour Ward' }])).toMatchObject({
      region: null,
      key: 'harbour ward',
    });
    expect(placeOf([])).toEqual({ region: null, name: null, key: null });
  });
});

it('gives the district of a whole postcode, and nothing of anything else', () => {
  expect(['nf1 0aa', 'EC1A1BB', 'M1 1AE'].map(districtOfPostcode)).toEqual(['NF1', 'EC1A', 'M1']);
  expect(['NF1', '9999', '', 'NF1 0A'].map(districtOfPostcode)).toEqual([null, null, null, null]);
});
