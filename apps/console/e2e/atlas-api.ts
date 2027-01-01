// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Stands in for the API for the Funding Map screens: one source of open
// grants data, four funders, two themes and a gap that is due another look.
// Every funder, recipient and grant in it is made up. Each answer has the
// shape of its contract, which the compiler checks.

import { mapPlaceCodes, mapPlaces } from '@pixel-scientists/atlas/contracts';
import type {
  AtlasSettings,
  Facts,
  Funder,
  Gap,
  GapGrid,
  GapSummary,
  OpenGrant,
  OpenGrantSummary,
  Overview,
  SavedView,
  SourceList,
  Stage,
  Theme,
  UnplacedList,
} from '@pixel-scientists/atlas/contracts';
import type { Page } from '@playwright/test';

import { funding, inCrm, ORGANISATION } from '../src/atlas/funding-fixtures.ts';
import { consoleSession, stubApi } from './auth-api.ts';
import type { Handler, Reply, SentRequest } from './auth-api.ts';

const ok = (body: unknown): Reply => ({ status: 200, body });
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const ids = {
  gap: uuid(1),
  funder: uuid(2),
  grant: uuid(3),
  person: uuid(4),
  organisation: ORGANISATION,
};

const STAMP = '2026-11-03T09:00:00.000Z';
const from = { year: 2022, name: '2022/23' };
const to = { year: 2026, name: '2026/27' };
const currency = 'GBP';

const credits = [
  {
    title: 'Example open grants',
    credit: 'Contains made-up data from Example Open Grants.',
    licence: 'Creative Commons Attribution 4.0',
    licenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
    loadedAt: STAMP,
  },
];

const themes: Theme[] = [
  {
    id: uuid(10),
    name: 'Digital inclusion',
    description: 'Getting online, devices, and confidence with technology.',
    words: ['digital', 'internet', 'laptops'],
    archived: false,
    updatedAt: STAMP,
    grants: 41,
  },
  {
    id: uuid(11),
    name: 'Sport and physical activity',
    description: null,
    words: ['sport', 'football'],
    archived: true,
    updatedAt: STAMP,
    grants: 60,
  },
];
const digital = { id: uuid(10), name: 'Digital inclusion' };

const stages: Stage[] = [
  {
    id: uuid(20),
    name: 'Looking into it',
    closes: false,
    archived: false,
    updatedAt: STAMP,
    gaps: 1,
  },
  { id: uuid(21), name: 'Acted on', closes: true, archived: false, updatedAt: STAMP, gaps: 0 },
];

/** Money in each place on the map, in pounds, so that every shade shows. */
const pounds = [698, 0, 27, 690, 442, 217, 365, 133, 384, 248, 422, 1192];
const byPlace = mapPlaceCodes.map((place, index) => ({
  place,
  grants: (pounds[index] ?? 0) === 0 ? 0 : 10 + index,
  amountMinor: (pounds[index] ?? 0) * 100_000,
}));

const total = { grants: 176, amountMinor: 481_800_000, ownGrants: 12, ownAmountMinor: 9_600_000 };

const overview: Overview = {
  isSetUp: true,
  hasSources: true,
  currency,
  from,
  to,
  ...total,
  funders: 4,
  hasOwn: true,
  todo: {
    failing: [{ id: uuid(30), title: 'Example open grants', reason: 'unavailable' }],
    stale: 1,
    unplaced: 2,
    unplacedGrants: 5,
    gapsDue: 1,
    myGapsDue: 1,
    openGaps: 1,
  },
  years: [2022, 2023, 2024, 2025, 2026].map((year, index) => ({
    year,
    name: `${String(year)}/${String(year - 1999)}`,
    grants: 30 + index,
    amountMinor: 80_000_000 + index * 9_000_000,
    ownAmountMinor: 1_900_000,
  })),
  places: [...byPlace]
    .sort((a, b) => b.amountMinor - a.amountMinor)
    .map((row) => ({ ...row, ownAmountMinor: 800_000 })),
  thinnest: mapPlaceCodes
    .slice(0, 3)
    .map((place, grants) => ({ place, themeId: digital.id, theme: digital.name, grants })),
  credits,
};

/** The same total, however it is broken down. */
const facts = (
  by: Facts['by'],
  rows: readonly (readonly [key: string, label: string])[],
): Facts => ({
  by,
  rows: rows.map(([key, label], index) => ({
    key,
    label,
    grants: byPlace[index]?.grants ?? 0,
    amountMinor: byPlace[index]?.amountMinor ?? 0,
    ownGrants: 1,
    ownAmountMinor: 800_000,
  })),
  moreRows: by === 'funder' ? 14 : 0,
  total,
  currency,
  from,
  to,
  otherCurrency: 2,
  ownOtherCurrency: 0,
  hasOwn: true,
  credits,
});

const factsBy: Readonly<Record<Facts['by'], Facts>> = {
  place: facts('place', [
    ...mapPlaceCodes.map((place) => [place, mapPlaces[place].name] as const),
    ['unknown', 'Place not known'],
  ]),
  theme: facts('theme', [[digital.id, digital.name]]),
  funder: facts('funder', [
    [ids.funder, 'Quillhaven Foundation'],
    [uuid(5), 'Merrowdale Trust'],
  ]),
  size: facts('size', [
    ['0', 'Under £1,000'],
    ['1', '£1,000 or more'],
  ]),
  year: facts(
    'year',
    overview.years.map(({ year, name }) => [String(year), name] as const),
  ),
};

const grid: GapGrid = {
  themes: [digital, { id: uuid(12), name: 'Housing and homelessness' }],
  cells: [digital.id, uuid(12)].flatMap((themeId) =>
    mapPlaceCodes.map((place, index) => ({
      place,
      themeId,
      grants: index,
      amountMinor: index * 1_200_000,
      ownGrants: index % 4 === 1 ? 2 : 0,
      gapId: themeId === digital.id && index === 2 ? ids.gap : null,
    })),
  ),
  few: 3,
  currency,
  from,
  to,
  hasOwn: true,
  credits,
};

const gapSummary: GapSummary = {
  id: ids.gap,
  title: 'Little help to get online in the North East',
  place: 'E12000001',
  theme: digital,
  stage: { id: uuid(20), name: 'Looking into it', closes: false },
  owner: { id: uuid(40), name: 'Mary Somerville' },
  reviewOn: '2026-11-01',
  reviewDue: true,
  notedAt: STAMP,
};

const gap: Gap = {
  ...gapSummary,
  updatedAt: STAMP,
  why: 'Three applicants said they could find nobody else to ask.',
  notedBy: 'Mary Somerville',
  currency,
  from,
  to,
  then: { grants: 1, amountMinor: 1_850_000, ownGrants: 0, ownAmountMinor: 0 },
  now: { grants: 3, amountMinor: 4_100_000, ownGrants: 1, ownAmountMinor: 500_000 },
  since: null,
  closedAt: null,
  notes: [{ id: uuid(41), body: 'Rang two neighbouring funders.', by: 'Ada Example', at: STAMP }],
};

const grant: OpenGrantSummary = {
  id: ids.grant,
  title: 'Laptops to borrow',
  funderId: ids.funder,
  funder: 'Quillhaven Foundation',
  recipient: 'Harbour Lane Community Kitchen',
  toIndividual: false,
  amountMinor: 1_850_000,
  currency,
  awardedOn: '2026-05-12',
  place: 'E12000001',
  placeName: null,
};
/** A grant to a person, which never says who. */
const toPerson: OpenGrantSummary = {
  ...grant,
  id: ids.person,
  title: null,
  recipient: null,
  toIndividual: true,
  place: null,
  placeName: 'Marlow End and district',
};

const wholeGrant: OpenGrant = {
  ...grant,
  reference: '360G-madeup-0001',
  description: 'A library of laptops with internet access built in.',
  programme: 'Community fund',
  subjects: null,
  placedBy: 'recipient',
  themes: [digital],
  source: credits[0] as OpenGrant['source'],
  publisher: 'Quillhaven Foundation',
  others: [{ ...grant, id: uuid(6), title: 'Digital champions' }],
};

const funder: Funder = {
  id: ids.funder,
  name: 'Quillhaven Foundation',
  reference: 'XI-MADEUP-001',
  isOwn: false,
  currency,
  grants: 60,
  amountMinor: 212_000_000,
  otherCurrency: 1,
  typicalMinor: 9_200_000,
  firstAwardedOn: '2022-05-01',
  lastAwardedOn: '2026-05-12',
  years: overview.years.map(({ year, name, grants, amountMinor }) => ({
    key: String(year),
    label: name,
    grants,
    amountMinor,
  })),
  places: byPlace.map(({ place, ...row }) => ({
    key: place,
    label: mapPlaces[place].name,
    ...row,
  })),
  themes: [{ key: digital.id, label: digital.name, grants: 12, amountMinor: 9_000_000 }],
  sizes: [{ key: '1', label: '£1,000 or more', grants: 60, amountMinor: 212_000_000 }],
  recent: [grant, toPerson],
  credits,
};

const sources: SourceList = {
  sources: [
    {
      id: uuid(30),
      title: 'Example open grants',
      credit: 'Contains made-up data from Example Open Grants.',
      licence: 'Creative Commons Attribution 4.0',
      licenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
      since: '2015-04-01',
      loadedAt: STAMP,
      lastCheckedAt: '2026-11-08T04:00:00.000Z',
      lastFailure: 'unavailable',
      grants: 176,
      leftOut: [{ reason: 'no_date', grants: 3 }],
      loads: [
        { finishedAt: STAMP, grants: 176 },
        { finishedAt: '2026-10-03T09:00:00.000Z', grants: 170 },
      ],
    },
  ],
  licences: [
    {
      licence: 'Open Government Licence v3.0',
      licenceUrl: 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/',
      grants: 40,
    },
  ],
};

/** Nobody has said where it belongs. */
const NEVER = '1970-01-01T00:00:00.000Z';
const unplaced: UnplacedList = {
  places: [
    {
      key: 'marlow end and district',
      name: 'Marlow End and district',
      grants: 4,
      place: null,
      updatedAt: NEVER,
    },
    { key: 'larchmere', name: 'Larchmere', grants: 1, place: 'E12000003', updatedAt: STAMP },
  ],
  nextCursor: null,
  silent: 7,
  own: {
    places: [
      { key: 'postcode zz1', name: 'Postcodes in ZZ1', grants: 2, place: null, updatedAt: NEVER },
    ],
    silent: 1,
  },
};

const views: SavedView[] = [
  {
    id: uuid(50),
    name: 'Digital money in the North East',
    filters: { place: 'E12000001', theme: digital.id },
    shared: true,
    isMine: true,
    canRemove: true,
    by: 'Mary Somerville',
  },
  {
    id: uuid(51),
    name: 'Small grants',
    filters: { size: 0 },
    shared: true,
    isMine: false,
    canRemove: false,
    by: 'Ada Example',
  },
];

const settings: AtlasSettings = {
  updatedAt: '2026-12-01T09:00:00.000Z',
  years: 5,
  fewGrants: 3,
  sizeEdges: [100_000],
  ownFunder: null,
  currency,
};

export interface AtlasOptions {
  /** A workspace that has set nothing up, on an install with no source. */
  empty?: boolean;
  /** What every answer about the map is broken down by, as a stub cannot see the question. */
  by?: Facts['by'];
  more?: Readonly<Record<string, Handler>>;
}

export function stubAtlas(
  page: Page,
  { empty = false, by = 'place', more = {} }: AtlasOptions = {},
): Promise<SentRequest[]> {
  const at = 'GET /console/funding-map';
  const nothing: Overview = {
    ...overview,
    isSetUp: false,
    hasSources: false,
    grants: 0,
    amountMinor: 0,
    funders: 0,
    hasOwn: false,
    ownGrants: 0,
    ownAmountMinor: 0,
    todo: {
      failing: [],
      stale: 0,
      unplaced: 0,
      unplacedGrants: 0,
      gapsDue: 0,
      myGapsDue: 0,
      openGaps: 0,
    },
    years: overview.years.map((year) => ({
      ...year,
      grants: 0,
      amountMinor: 0,
      ownAmountMinor: 0,
    })),
    places: overview.places.map((place) => ({
      ...place,
      grants: 0,
      amountMinor: 0,
      ownAmountMinor: 0,
    })),
    thinnest: [],
    credits: [],
  };
  return stubApi(page, {
    'GET /auth/session': ok(
      consoleSession({
        modules: ['grants', 'atlas', 'crm'],
        permissions: [
          'atlas.map.read',
          'atlas.gaps.manage',
          'atlas.matches.manage',
          'atlas.settings.manage',
          'crm.records.read',
          'party.records.read',
        ],
      }),
    ),
    [at]: ok(empty ? nothing : overview),
    [`${at}/facts`]: ok(factsBy[by]),
    [`${at}/gap-grid`]: ok(empty ? { ...grid, themes: [], cells: [] } : grid),
    [`${at}/gaps`]: ok({ gaps: empty ? [] : [gapSummary], nextCursor: null }),
    [`${at}/gaps/${ids.gap}`]: ok(gap),
    [`${at}/gaps/${ids.gap}/history`]: ok({ events: [], nextCursor: null }),
    [`${at}/gap-owners`]: ok({ members: [{ id: uuid(40), name: 'Mary Somerville' }] }),
    [`${at}/funders`]: ok({
      funders: empty
        ? []
        : [
            {
              id: ids.funder,
              name: 'Quillhaven Foundation',
              grants: 60,
              amountMinor: 212_000_000,
              lastAwardedOn: '2026-05-12',
              isOwn: false,
            },
          ],
      nextCursor: 'NTA',
      currency,
      from,
      to,
      credits,
    }),
    [`${at}/funders/${ids.funder}`]: ok(funder),
    [`${at}/grants`]: ok({ grants: [grant, toPerson], nextCursor: null, from, to, credits }),
    [`${at}/grants/${ids.grant}`]: ok(wholeGrant),
    [`${at}/sources`]: ok(empty ? { sources: [], licences: [] } : sources),
    [`${at}/unplaced`]: ok(unplaced),
    [`${at}/themes`]: ok({ themes }),
    [`${at}/stages`]: ok({ stages }),
    [`${at}/views`]: ok({ views }),
    [`${at}/settings`]: ok(settings),
    [`${at}/organisations/${ORGANISATION}`]: ok(funding),
    [`${at}/organisations/${ORGANISATION}/grants`]: ok({
      grants: funding.recent,
      nextCursor: 'NTA',
    }),
    ...inCrm,
    ...more,
  });
}
