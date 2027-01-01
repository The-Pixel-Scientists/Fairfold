// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who else funds one made-up organisation, for the screen tests here and the
// accessibility checks in e2e/atlas-api.ts. Every name and number is
// invented. It has the shape of its contract, which the compiler checks.

import type { OrganisationFunding } from '@pixel-scientists/atlas/contracts';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const ORGANISATION = uuid(1);
export const FUNDER = uuid(901);
export const SAME_NAME = uuid(910);
export const ANSWER = uuid(920);

const grant = (n: number, title: string, amountMinor: number, awardedOn: string) => ({
  id: uuid(930 + n),
  title,
  funderId: FUNDER,
  funder: 'Quillhaven Foundation',
  recipient: 'Riverside Trust',
  toIndividual: false,
  amountMinor,
  currency: 'GBP',
  awardedOn,
  place: 'E12000001',
  placeName: null,
});

export const funding: OrganisationFunding = {
  organisationId: ORGANISATION,
  name: 'Riverside Trust',
  hasData: true,
  currency: 'GBP',
  numbers: [{ scheme: 'GB-CHC', number: '1000001', verified: true }],
  grants: 4,
  amountMinor: 3_100_000,
  otherCurrency: 1,
  funderCount: 2,
  firstAwardedOn: '2023-06-01',
  lastAwardedOn: '2026-05-12',
  own: { grants: 2, amountMinor: 1_500_000 },
  perhapsUs: null,
  years: [
    { year: 2023, name: '2023/24', grants: 1, amountMinor: 600_000 },
    { year: 2024, name: '2024/25', grants: 0, amountMinor: 0 },
    { year: 2025, name: '2025/26', grants: 1, amountMinor: 500_000 },
    { year: 2026, name: '2026/27', grants: 2, amountMinor: 2_000_000 },
  ],
  funders: [
    {
      id: FUNDER,
      name: 'Quillhaven Foundation',
      grants: 3,
      amountMinor: 2_600_000,
      lastAwardedOn: '2026-05-12',
    },
    {
      id: uuid(902),
      name: 'Merrowdale Trust',
      grants: 1,
      amountMinor: 500_000,
      lastAwardedOn: '2025-10-02',
    },
  ],
  alsoKnownAs: [{ name: 'Riverside Community Trust', grants: 1 }],
  recent: [
    grant(1, 'Laptops to borrow', 2_000_000, '2026-05-12'),
    grant(2, 'Digital champions', 600_000, '2023-06-01'),
  ],
  suggestions: [
    {
      grantId: SAME_NAME,
      name: 'Riverside Trust Ltd',
      reference: 'GB-CHC-1000002',
      number: 'GB-CHC-1000002',
      grants: 2,
      amountMinor: 900_000,
      otherCurrency: 0,
      funders: ['Merrowdale Trust'],
      funderCount: 1,
      firstAwardedOn: '2024-02-01',
      lastAwardedOn: '2025-02-01',
      places: ['E12000009'],
      updatedAt: '1970-01-01T00:00:00.000Z',
    },
  ],
  moreSuggestions: 0,
  answers: [
    {
      id: ANSWER,
      name: 'Riverside Trust',
      reference: null,
      same: true,
      by: 'Mary Somerville',
      at: '2026-11-03T09:00:00.000Z',
    },
  ],
  licences: [{ licence: 'Open Government Licence v3.0', licenceUrl: 'https://example.org/ogl' }],
  credits: [
    {
      title: 'Example open grants',
      credit: 'Contains made-up data.',
      licence: 'Example licence',
      licenceUrl: 'https://example.org/licence',
      loadedAt: '2026-11-03T09:00:00.000Z',
    },
  ],
};

/** An organisation nobody has published a grant to, with no number to find one by. */
export const nothing: OrganisationFunding = {
  ...funding,
  numbers: [],
  grants: 0,
  amountMinor: 0,
  otherCurrency: 0,
  funderCount: 0,
  firstAwardedOn: null,
  lastAwardedOn: null,
  own: { grants: 0, amountMinor: 0 },
  years: [],
  funders: [],
  alsoKnownAs: [],
  recent: [],
  suggestions: [],
  answers: [],
  licences: [],
};

const answer = (body: unknown) => ({ status: 200, body });

/** The organisation's page in CRM, without anything Funding Map adds. */
export const inCrm = {
  [`GET /console/crm/organisations/${ORGANISATION}`]: answer({
    state: 'current',
    status: 'active',
    organisation: {
      id: ORGANISATION,
      name: 'Riverside Trust',
      legalForm: 'registered_charity',
      identifiers: [],
      registeredAddress: {
        line1: '1 Mill Lane',
        line2: null,
        town: 'Northfield',
        postcode: 'NF1 3QR',
        countryCode: 'GB',
      },
      website: null,
      updatedAt: '2026-10-01T09:00:00.000Z',
      contacts: [],
    },
    lists: [],
    externalReferences: [],
    timeline: { interactions: 0, latestAt: '2026-11-02T10:00:00.000Z' },
  }),
  [`GET /console/crm/parties/${ORGANISATION}/timeline`]: answer({
    interactions: [],
    nextCursor: null,
  }),
};
