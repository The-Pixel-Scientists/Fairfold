// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Funding Map's demo (#365, ADR 0086): a made-up source of open grants data,
// loaded through the same functions the daily job uses, and what Hollinsea
// has made of it: the usual themes and stages, two gaps it is following, one
// it has acted on, and views it goes back to.
//
// Every funder, recipient and grant is invented here, by a fixed sequence, so
// two demos hold the same ones. Nothing is taken from a real publisher, and
// the source says so in the credit under every page. Sport in Northern
// Ireland, digital skills in the North East and a few others are left thin
// on purpose, so the comparison has something to show.

import { createHash } from 'node:crypto';

import type { PartWriter } from '../wave1/write.ts';
import { organisationKinds, places } from '../../names.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY);
const dateOn = (days: number) => at(days).toISOString().slice(0, 10);

/** The themes a new workspace starts with (modules/atlas/src/server/defaults.ts). */
export const themes: readonly (readonly [
  name: string,
  description: string,
  words: readonly string[],
])[] = [
  [
    'Children and young people',
    'Youth work, play, early years and support outside school.',
    ['children', 'young people', 'youth', 'early years', 'play scheme', 'teenagers'],
  ],
  [
    'Education and skills',
    'Learning at any age, training and getting ready for work.',
    ['education', 'school', 'training', 'skills', 'literacy', 'numeracy', 'apprenticeship'],
  ],
  [
    'Digital inclusion',
    'Getting online, devices, and confidence with technology.',
    ['digital', 'internet', 'online skills', 'laptops', 'computers', 'coding'],
  ],
  [
    'Health and wellbeing',
    'Physical and mental health, and care.',
    ['health', 'mental health', 'wellbeing', 'counselling', 'dementia', 'hospice'],
  ],
  [
    'Poverty and cost of living',
    'Food, fuel, debt and money advice.',
    ['poverty', 'food bank', 'hardship', 'debt', 'fuel', 'cost of living', 'pantry'],
  ],
  [
    'Housing and homelessness',
    'Somewhere safe to live, and help for people without it.',
    ['housing', 'homeless', 'homelessness', 'rough sleeping', 'refuge', 'tenancy'],
  ],
  [
    'Older people',
    'Later life, and company for people on their own.',
    ['older people', 'elderly', 'later life', 'loneliness', 'befriending', 'lunch club'],
  ],
  [
    'Disabled people',
    'Access, independence and equal chances.',
    ['disabled', 'disability', 'accessible', 'learning disabilities', 'autism', 'deaf'],
  ],
  [
    'Arts, culture and heritage',
    'Making, performing, collecting and looking after the past.',
    ['arts', 'music', 'theatre', 'heritage', 'museum', 'culture', 'festival'],
  ],
  [
    'Sport and physical activity',
    'Clubs, coaching, pitches and getting moving.',
    ['sport', 'football', 'swimming', 'cricket', 'physical activity', 'coaching'],
  ],
  [
    'Environment and climate',
    'Nature, energy and living within our means.',
    ['environment', 'climate', 'biodiversity', 'woodland', 'recycling', 'energy', 'wildlife'],
  ],
  [
    'Community places and groups',
    'Halls, hubs and the groups that use them.',
    ['community centre', 'village hall', 'community hub', 'neighbourhood', 'volunteers'],
  ],
];

/** And its stages. */
export const stages: readonly (readonly [name: string, closes: boolean])[] = [
  ['Noted', false],
  ['Looking into it', false],
  ['Planning to act', false],
  ['Acted on', true],
  ['Not for us', true],
];

/** What a grant for each theme is called and says, in the theme's own words. */
const about: readonly (readonly (readonly [title: string, description: string])[])[] = [
  [
    ['Youth club nights', 'Two evenings a week of activities for young people aged 11 to 18.'],
    ['Summer play scheme', 'Six weeks of free activities and lunches for children.'],
    ['Early years outreach', 'A worker to visit families with children under five.'],
  ],
  [
    ['Adult literacy classes', 'Weekly classes with a qualified tutor and a place to practise.'],
    ['Work skills course', 'Training, mock interviews and a reference at the end.'],
    ['After-school homework room', 'A quiet room, a tutor and a hot drink after school.'],
  ],
  [
    ['Laptops to borrow', 'A library of laptops with internet access built in.'],
    ['Digital champions', 'One-to-one help to get online and stay safe there.'],
  ],
  [
    ['Counselling sessions', 'Free counselling for people waiting for mental health support.'],
    ['Memory café', 'A weekly café for people living with dementia and whoever cares for them.'],
    ['Wellbeing on Wednesdays', 'Walking, talking and a nurse on hand, for wellbeing.'],
  ],
  [
    ['Food bank running costs', 'Rent, a van and a freezer for a busy food bank.'],
    ['Debt advice worker', 'An adviser two days a week for people in debt.'],
    ['Winter hardship fund', 'Small payments for fuel and essentials in a hard winter.'],
  ],
  [
    ['Night shelter', 'Beds, breakfast and support for people who are rough sleeping.'],
    ['Tenancy support', 'Help for people who were homeless to keep a first tenancy.'],
  ],
  [
    ['Lunch club', 'A hot meal and company twice a week for older people.'],
    ['Befriending calls', 'Trained callers for people who are lonely in later life.'],
  ],
  [
    ['Accessible minibus', 'A minibus with a lift, for disabled members and their carers.'],
    ['Autism-friendly Saturdays', 'Quiet sessions for families living with autism.'],
  ],
  [
    ['Brass band instruments', 'Instruments and lessons, so anybody can learn music.'],
    ['Heritage open days', 'Opening a listed building and telling its heritage well.'],
    ['Community theatre', 'A play written and performed by people who live here.'],
  ],
  [
    ['Football pitch repairs', 'Drainage and new turf for a pitch six football teams share.'],
    ['Learn to swim', 'Swimming lessons for families who could not pay for them.'],
    ['Coaching badges', 'Coaching qualifications for twelve new coaches.'],
  ],
  [
    ['Community woodland', 'Planting two hectares of woodland, with paths through it.'],
    ['Repair and recycling shed', 'Mending what would be thrown away, and recycling the rest.'],
    ['Solar panels', 'Panels and a battery, to cut energy bills for good.'],
  ],
  [
    ['Village hall roof', 'A new roof for a village hall that eleven groups share.'],
    ['Community hub manager', 'A manager to keep a community hub open six days a week.'],
    ['Neighbourhood small grants', 'Pots of up to £500 for ideas from the neighbourhood.'],
  ],
];

export interface DemoFunder {
  readonly name: string;
  /** A middling grant, in pounds. */
  readonly typical: number;
  readonly grants: number;
  /** The region four in five of its grants go to. */
  readonly home?: string;
  /** The theme most of its grants are for. */
  readonly cause?: string;
}

export const funders: readonly DemoFunder[] = [
  { name: 'Quillhaven Foundation', typical: 85_000, grants: 190 },
  { name: 'Merrowdale Trust', typical: 24_000, grants: 170 },
  { name: 'The Oddfield Bequest', typical: 6_500, grants: 150, home: 'E12000003' },
  { name: 'Fennimere Community Foundation', typical: 4_200, grants: 210, home: 'E12000001' },
  { name: 'Tarnwick Charitable Trust', typical: 15_000, grants: 120, home: 'E12000002' },
  { name: 'Saltburrow Family Fund', typical: 2_800, grants: 110, home: 'E12000009' },
  { name: 'Loomsby Mill Trust', typical: 9_500, grants: 90, home: 'E12000002' },
  { name: 'Harrowgill Endowment', typical: 160_000, grants: 45 },
  {
    name: 'Peverdown Youth Fund',
    typical: 12_000,
    grants: 95,
    home: 'E12000008',
    cause: 'Children and young people',
  },
  { name: 'Skerrivane Foundation', typical: 32_000, grants: 70, home: 'S92000003' },
  { name: 'Glenbrannock Trust', typical: 18_000, grants: 85, home: 'S92000003' },
  { name: 'Cwmhelyg Community Fund', typical: 7_500, grants: 80, home: 'W92000004' },
  { name: 'Lough Tarragh Trust', typical: 11_000, grants: 60, home: 'N92000002' },
  {
    name: 'Brackwater Environment Fund',
    typical: 27_000,
    grants: 65,
    home: 'E12000006',
    cause: 'Environment and climate',
  },
  { name: 'Wexmoor Arts Trust', typical: 14_000, grants: 75, cause: 'Arts, culture and heritage' },
  {
    name: 'Dunnockshaw Sports Trust',
    typical: 5_500,
    grants: 85,
    home: 'E12000005',
    cause: 'Sport and physical activity',
  },
];

/** Places by code, and how often a funder with no home place gives there. */
const regions = [
  ['E12000007', 22],
  ['E12000002', 14],
  ['E12000003', 11],
  ['E12000005', 9],
  ['E12000008', 9],
  ['E12000009', 8],
  ['E12000001', 5],
  ['E12000004', 6],
  ['E12000006', 6],
  ['W92000004', 5],
  ['S92000003', 8],
  ['N92000002', 3],
] as const;

/** Pairs of region and theme that almost nobody in the made-up data funds. */
export const thin = new Set([
  'E12000001 Digital inclusion',
  'E12000001 Housing and homelessness',
  'E12000004 Housing and homelessness',
  'E12000004 Disabled people',
  'E12000006 Digital inclusion',
  'W92000004 Environment and climate',
  'N92000002 Digital inclusion',
  'N92000002 Housing and homelessness',
  'N92000002 Sport and physical activity',
]);

/** Numbers from 0 up to 1 in the same order every time (mulberry32). */
export function sequence(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** What Hollinsea publishes its own grants under (grants.publisher_setting in desk.ts). */
export const OWN_REF = 'XI-DEMO-HOLLINSEA';

/** A row a published file would become (atlas.add_open_grants, migrations 0439 and 0560). */
export type OpenGrantRow = Readonly<Record<string, string | number | null>>;

const ENDING =
  / (?:ltd|limited|cic|cio|scio|plc|llp|registered charity|community interest company|charitable incorporated organisation)$/;

/** A recipient's name as the loader keeps it to compare (nameKey in modules/atlas). */
export function recipientKey(name: string): string {
  let key = name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/\([^()]*\)/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/(?<=\p{L})['’](?=\p{L})/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/^the /, '');
  while (ENDING.test(key)) key = key.replace(ENDING, '');
  return key;
}

/** An amount near a funder's usual one, in pence, rounded as funders round. */
export function amountNear(typical: number, next: () => number): number {
  const exact = typical * (0.35 + next() * next() * 4);
  const step = exact < 10_000 ? 50 : exact < 100_000 ? 500 : 5_000;
  return Math.max(200, Math.round(exact / step) * step) * 100;
}

/** Grants to groups Hollinsea has no reason to know, which fill the map. */
export function openGrants(): OpenGrantRow[] {
  const next = sequence(365);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T;
  const weight = regions.reduce((sum, [, share]) => sum + share, 0);
  const anywhere = (): string => {
    let left = next() * weight;
    return regions.find(([, share]) => (left -= share) < 0)?.[0] ?? 'E12000007';
  };
  return funders.flatMap(({ name: funder, typical, grants, home, cause }, funderIndex) =>
    Array.from({ length: grants }, (_, index) => {
      let region = home !== undefined && next() < 0.8 ? home : anywhere();
      const favourite = themes.findIndex(([name]) => name === cause);
      const theme =
        favourite >= 0 && next() < 0.85 ? favourite : Math.floor(next() * themes.length);
      if (thin.has(`${region} ${themes[theme]?.[0] ?? ''}`) && next() < 0.93) region = 'E12000007';
      const [title, description] = pick(about[theme] ?? []);
      const place = pick(places);
      const [kind] = pick(organisationKinds);
      const recipient = kind.replace('{place}', place);
      const amount = amountNear(typical, next);
      const person = funder === 'Saltburrow Family Fund' && index % 9 === 4;
      const unplaced = index % 37 === 11;
      return {
        grant_ref: `360G-madeup-${String(funderIndex + 1).padStart(2, '0')}-${String(index + 1).padStart(4, '0')}`,
        funder_ref: `XI-MADEUP-${String(funderIndex + 1).padStart(3, '0')}`,
        funder_name: funder,
        recipient_kind: person ? 'individual' : 'organisation',
        recipient_name: person ? null : recipient,
        recipient_ref: null,
        title: person ? null : title,
        description: person ? null : `${description} In and around ${place}.`,
        programme: null,
        subjects: null,
        currency: 'GBP',
        amount_minor: amount,
        // Newer years hold more, as more funders publish, and the newest is part-way through.
        awarded_on: dateOn(-25 - Math.floor(next() ** 1.25 * 1_750)),
        region_code: unplaced ? null : region,
        place_name: unplaced ? `${place} and district` : null,
        place_key: unplaced ? `${place.toLowerCase()} and district` : null,
        placed_by: unplaced ? null : 'recipient',
        licence: null,
        licence_url: null,
        publisher: funder,
        recipient_charity: null,
        recipient_company: null,
        recipient_key: person ? null : recipientKey(recipient),
      };
    }),
  );
}

const LICENCE = 'https://creativecommons.org/publicdomain/zero/1.0/';

/** Loads the made-up source as the daily job would, each step as the function's own owner. */
async function loadOpenGrants(
  { client }: PartWriter,
  grants: readonly OpenGrantRow[],
): Promise<void> {
  const as = async <T>(name: string, text: string, values: readonly unknown[]): Promise<T> => {
    await client.query(`SET LOCAL ROLE ${client.escapeIdentifier(`owner_atlas_${name}`)}`);
    const { rows } = await client.query<{ value: T }>(text, [...values]);
    await client.query('RESET ROLE');
    return rows[0]?.value as T;
  };
  await as('set_open_sources', 'SELECT atlas.set_open_sources($1::jsonb) AS value', [
    JSON.stringify([
      {
        key: 'made-up',
        title: 'Made-up grants for the demo',
        licence: 'Creative Commons Zero (CC0)',
        licence_url: LICENCE,
        credit:
          'Every funder, recipient and grant here is invented for this demo. None is real, and nothing comes from a real publisher.',
        since: null,
      },
    ]),
  ]);
  const load = await as<string>('start_open_load', 'SELECT atlas.start_open_load($1) AS value', [
    'made-up',
  ]);
  for (let from = 0; from < grants.length; from += 1000) {
    await as('add_open_grants', 'SELECT atlas.add_open_grants($1, $2::jsonb) AS value', [
      load,
      JSON.stringify(grants.slice(from, from + 1000)),
    ]);
  }
  await as('finish_open_load', 'SELECT atlas.finish_open_load($1, $2, NULL, $3) AS value', [
    load,
    createHash('sha256').update(JSON.stringify(grants)).digest(),
    JSON.stringify({ no_amount: 12, no_date: 3 }),
  ]);
}

interface DemoGap {
  readonly title: string;
  readonly why: string;
  readonly region: string | null;
  readonly theme: string | null;
  readonly stage: string;
  readonly noted: number;
  readonly review: number | null;
  readonly closed?: number;
  readonly notes: readonly (readonly [days: number, body: string])[];
}

const gaps: readonly DemoGap[] = [
  {
    title: 'Little help to get online in the North East',
    why: 'Three of our own applicants last year said they could find nobody else to ask. Most digital money we can see goes to London.',
    region: 'E12000001',
    theme: 'Digital inclusion',
    stage: 'Looking into it',
    noted: -190,
    review: -4,
    notes: [
      [
        -150,
        'Rang two neighbouring funders. Neither has a digital programme, and one may join us.',
      ],
      [-41, 'The board would like a costed option for the spring.'],
    ],
  },
  {
    title: 'Housing support is thin outside the cities',
    why: 'Tenancy support came up in nearly every visit this year.',
    region: 'E12000001',
    theme: 'Housing and homelessness',
    stage: 'Noted',
    noted: -33,
    review: 58,
    notes: [],
  },
  {
    title: 'Repairs to village halls',
    why: 'Halls lost their last large funder and roofs do not wait.',
    region: null,
    theme: 'Community places and groups',
    stage: 'Acted on',
    noted: -420,
    review: null,
    closed: -120,
    notes: [[-121, 'Halls are now a priority in our own small grants. Closing this.']],
  },
];

/** The financial year, from April, that holds `day`. */
const yearOf = (day: Date) =>
  day.getUTCMonth() >= 3 ? day.getUTCFullYear() : day.getUTCFullYear() - 1;

/** What the made-up grants held on the day a gap was noted, by the theme's words as the map counts. */
function heldThen(gap: DemoGap, firstDay: string, grants: readonly OpenGrantRow[]) {
  const words = themes.find(([name]) => name === gap.theme)?.[2] ?? [];
  const uses = new RegExp(`\\b(?:${words.join('|')})\\b`, 'i');
  const noted = dateOn(gap.noted);
  const held = grants.filter(
    (grant) =>
      grant['funder_ref'] !== OWN_REF &&
      (gap.region === null || grant['region_code'] === gap.region) &&
      uses.test(`${String(grant['title'])} ${String(grant['description'])}`) &&
      String(grant['awarded_on']) >= firstDay &&
      String(grant['awarded_on']) <= noted,
  );
  return {
    grants_then: held.length,
    amount_then_minor: held.reduce((sum, grant) => sum + Number(grant['amount_minor']), 0),
  };
}

/** Where staff said places the lookup cannot find belong. NF is no real postcode area. */
export const chosenPlaces = [
  ...[1, 2, 3, 4].map((n) => [`NF${String(n)}`, 'E12000001'] as const),
  ...[5, 6].map((n) => [`NF${String(n)}`, 'E12000003'] as const),
  ['NF7', 'E12000002'],
] as const;

/** What setting the tool up gives an organisation: its settings, and the usual themes and stages. */
async function writeMapSettings({ tenantId, insert, member }: PartWriter) {
  const admin = member('tenant_admin');
  const by = { created_by: admin, updated_by: admin };
  await insert('atlas.setting', { tenant_id: tenantId, ...by });
  const themeIds = new Map<string, string>();
  for (const [name, description, words] of themes) {
    themeIds.set(
      name,
      await insert('atlas.theme', { tenant_id: tenantId, name, description, words, ...by }),
    );
  }
  const stageIds = new Map<string, string>();
  for (const [name, closes] of stages) {
    stageIds.set(
      name,
      await insert('atlas.gap_stage', { tenant_id: tenantId, name, closes, ...by }),
    );
  }
  return { themeIds, stageIds };
}

/** A charity looking for money needs only the map itself, set up and ready to search. */
export async function writeCharityMap(writer: PartWriter): Promise<void> {
  await writeMapSettings(writer);
}

/** The open data, and what the funder has made of it. */
export async function writeFundingMap(
  writer: PartWriter,
  toOurs: readonly OpenGrantRow[],
): Promise<void> {
  const { client, tenantId, insert, member } = writer;
  const grants = [...openGrants(), ...toOurs];
  await loadOpenGrants(writer, grants);
  const admin = member('tenant_admin');
  const manager = member('programme_manager');
  const by = (who: string) => ({ created_by: who, updated_by: who });
  const { themeIds, stageIds } = await writeMapSettings(writer);
  for (const [district, region] of chosenPlaces) {
    await insert('atlas.place_choice', {
      tenant_id: tenantId,
      place_key: `postcode ${district.toLowerCase()}`,
      place_name: `Postcodes in ${district}`,
      region_code: region,
      ...by(admin),
    });
  }
  const stamps = [
    ['atlas.gap', 'set_created_at'],
    ['atlas.gap', 'set_updated_at'],
    ['atlas.gap_note', 'set_created_at'],
  ] as const;
  await backdated(client, stamps, async () => {
    for (const gap of gaps) {
      const last = yearOf(at(gap.noted));
      const gapId = await insert('atlas.gap', {
        tenant_id: tenantId,
        title: gap.title,
        why: gap.why,
        region_code: gap.region,
        theme_id: gap.theme === null ? null : themeIds.get(gap.theme),
        stage_id: stageIds.get(gap.stage),
        owner_id: manager,
        review_on: gap.review === null ? null : dateOn(gap.review),
        first_year_on: `${String(last - 4)}-04-01`,
        last_year_on: `${String(last + 1)}-03-31`,
        currency: 'GBP',
        ...heldThen(gap, `${String(last - 4)}-04-01`, grants),
        own_grants_then: 0,
        own_amount_then_minor: 0,
        closed_at: gap.closed === undefined ? null : at(gap.closed),
        created_at: at(gap.noted),
        updated_at: at(gap.closed ?? gap.notes.at(-1)?.[0] ?? gap.noted),
        ...by(manager),
      });
      for (const [days, body] of gap.notes) {
        await insert('atlas.gap_note', {
          tenant_id: tenantId,
          gap_id: gapId,
          body,
          created_at: at(days),
          created_by: manager,
        });
      }
    }
  });
  for (const [name, filters, who, shared] of [
    [
      'Digital money in the North East',
      { place: 'E12000001', theme: themeIds.get('Digital inclusion') },
      manager,
      true,
    ],
    ['Small grants everywhere', { size: 1 }, manager, false],
    ['Funders of older people', { theme: themeIds.get('Older people') }, admin, true],
  ] as const) {
    await insert('atlas.saved_view', {
      tenant_id: tenantId,
      name,
      filters: JSON.stringify(filters),
      shared,
      created_by: who,
    });
  }
}
