// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { grantRow } from './grant-row.ts';

const grant = (change: Record<string, unknown> = {}) => ({
  id: '360G-synthetic-1',
  title: ' Harbour \n youth club ',
  description: 'Weekly sessions.',
  currency: 'GBP',
  amountAwarded: 12_500.5,
  awardDate: '2026-05-01T00:00:00+00:00',
  fundingOrganization: [{ id: 'GB-CHC-0000001', name: 'Synthetic Foundation' }],
  recipientOrganization: [
    { id: 'GB-CHC-0000002', name: 'Synthetic community trust', postalCode: 'NE1 7RU' },
  ],
  ...change,
});

const row = (change: Record<string, unknown> = {}) => {
  const read = grantRow(grant(change));
  if (read.row === undefined) throw new Error(read.leftOut);
  return read.row;
};

describe('grantRow', () => {
  it('reads a grant, tidied, and places it by its recipient', () => {
    expect(row()).toEqual({
      grant_ref: '360G-synthetic-1',
      funder_ref: 'GB-CHC-0000001',
      funder_name: 'Synthetic Foundation',
      recipient_kind: 'organisation',
      recipient_name: 'Synthetic community trust',
      recipient_ref: 'GB-CHC-0000002',
      title: 'Harbour youth club',
      description: 'Weekly sessions.',
      programme: null,
      subjects: null,
      currency: 'GBP',
      amount_minor: 1_250_050,
      awarded_on: '2026-05-01',
      region_code: 'E12000001',
      place_name: null,
      place_key: null,
      placed_by: 'recipient',
      licence: null,
      licence_url: null,
      publisher: null,
      recipient_charity: null,
      recipient_company: null,
      recipient_key: 'synthetic community trust',
    });
  });

  it('keeps the numbers a recipient is matched by, and none for a person', () => {
    expect(
      row({
        recipientOrganization: [
          { id: 'GB-COH-1234567', name: 'The Made-up Trust Ltd', charityNumber: 1234567 },
        ],
      }),
    ).toMatchObject({
      recipient_charity: 'GB-CHC-1234567',
      recipient_company: 'GB-COH-01234567',
      recipient_key: 'made up trust',
    });
    expect(
      row({
        recipientOrganization: undefined,
        recipientIndividual: [
          { id: 'GB-CHC-1234567', name: 'Perpetua Winterbourne', charityNumber: '1234567' },
        ],
      }),
    ).toMatchObject({
      recipient_name: null,
      recipient_charity: null,
      recipient_company: null,
      recipient_key: null,
    });
  });

  it('never keeps a postcode', () => {
    expect(JSON.stringify(row())).not.toMatch(/7RU/);
    expect(
      JSON.stringify(row({ recipientOrganization: [{ name: 'A', postalCode: 'DA1 1AA' }] })),
    ).not.toMatch(/DA1/);
  });

  it('puts the work before the recipient, and a council before a postcode', () => {
    expect(row({ beneficiaryLocation: [{ geoCode: 'W06000015' }] })).toMatchObject({
      region_code: 'W92000004',
      placed_by: 'delivery',
    });
    expect(
      row({
        recipientOrganization: [
          { name: 'A', postalCode: 'NE1 7RU', location: [{ geoCode: 'E08000035' }] },
        ],
      }).region_code,
    ).toBe('E12000003');
  });

  it.each([
    ['E92000001', 'E92000001'],
    ['S92000003', 'S92000003'],
    ['W92000004', 'W92000004'],
    ['N92000002', 'N92000002'],
    ['K02000001', 'UK'],
    ['KE', 'XX'],
  ])('reads %s, given as a country, as %s', (geoCode, region) => {
    const place = { geoCode, geoCodeType: 'CTRY' };
    expect(row({ beneficiaryLocation: [place] }).region_code).toBe(region);
    expect(row({ recipientOrganization: [{ name: 'A', location: [place] }] }).region_code).toBe(
      region,
    );
  });

  it('puts nobody abroad for a country written out in words', () => {
    for (const countryCode of ['United Kingdom', 'GB-SCT', 'GB', 'uk']) {
      expect(row({ beneficiaryLocation: [{ name: 'Scotland', countryCode }] }).region_code).toBe(
        'S92000003',
      );
    }
    expect(row({ beneficiaryLocation: [{ countryCode: 'KE' }] }).region_code).toBe('XX');
  });

  it('keeps what staff need to place one it cannot', () => {
    expect(
      row({ beneficiaryLocation: [{ name: 'Harbour Ward' }], recipientOrganization: [] }),
    ).toMatchObject({
      region_code: null,
      place_name: 'Harbour Ward',
      place_key: 'harbour ward',
      placed_by: null,
    });
  });

  it('uses the region an aggregator worked out, and not one it could not', () => {
    const extra = (region: string) =>
      row({
        recipientOrganization: [{ name: 'A' }],
        additional_data: { recipientRegionName: region },
      }).region_code;
    expect(extra('South West')).toBe('E12000009');
    expect(extra('Undetermined')).toBeNull();
  });

  it('drops who an individual is and what the grant was for', () => {
    const individual = row({
      recipientOrganization: undefined,
      recipientIndividual: [{ id: 'X', name: 'Synthetic Person' }],
      title: 'Grant to Synthetic Person',
      description: 'For Synthetic Person',
      beneficiaryLocation: [{ geoCode: 'E08000021' }],
    });
    expect(JSON.stringify(individual)).not.toMatch(/Synthetic Person/);
    expect(individual).toMatchObject({ recipient_kind: 'individual', region_code: 'E12000001' });
  });

  it.each([
    [{ id: ' ' }, 'no_id'],
    [{ fundingOrganization: [{ id: 'GB-1' }] }, 'no_funder'],
    [{ awardDate: '31/05/2026' }, 'no_date'],
    [{ awardDate: '2026-02-30' }, 'no_date'],
    [{ amountAwarded: null }, 'no_amount'],
    [{ amountAwarded: -5 }, 'no_amount'],
    // Twelve and a half where a comma is the decimal point: never 1,250.
    [{ amountAwarded: '12,50' }, 'no_amount'],
    [{ amountAwarded: '1.234,50' }, 'no_amount'],
    [{ amountAwarded: '' }, 'no_amount'],
    [{ amountAwarded: '-' }, 'no_amount'],
    [{ currency: 'XXXX1' }, 'no_amount'],
    [{ awardDate: '2019-12-31' }, 'too_old'],
  ])('leaves out %j as %s', (change, reason) => {
    expect(grantRow(grant(change), '2020-01-01')).toEqual({ leftOut: reason });
  });

  it('knows a funder with no id by its name, cut between characters', () => {
    const { funder_ref: ref } = row({
      fundingOrganization: [{ name: `${'x'.repeat(194)}\u{1f3a8} trust` }],
    });
    expect(ref).toBe(`name:${'x'.repeat(194)}\u{1f3a8}`);
    expect(ref.isWellFormed()).toBe(true);
  });

  it('reads anything at all without throwing', () => {
    for (const odd of [null, 7, 'text', [], {}, { id: {} }]) {
      expect(grantRow(odd)).toEqual({ leftOut: 'no_id' });
    }
    expect(row({ classifications: 'x', grantProgramme: {}, additional_data: 5 })).toMatchObject({
      subjects: null,
      programme: null,
    });
  });

  it('keeps the programme, the subjects once each, and the licence of the publisher', () => {
    expect(
      row({
        grantProgramme: [{ title: 'Places' }],
        classifications: [{ title: 'Youth' }, { title: 'Youth' }, { title: 'Sport' }],
        additional_data: {
          metadata: {
            source_license: 'https://creativecommons.org/licenses/by/4.0/',
            source_license_name: 'Creative Commons Attribution 4.0',
            publisher_name: 'Synthetic Foundation',
          },
        },
      }),
    ).toMatchObject({
      programme: 'Places',
      subjects: 'Youth; Sport',
      licence: 'Creative Commons Attribution 4.0',
      licence_url: 'https://creativecommons.org/licenses/by/4.0/',
      publisher: 'Synthetic Foundation',
    });
  });
});
