// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who else funds the groups Hollinsea knows (#877, ADR 0132): made-up grants
// from the Funding Map's made-up funders to about a third of its applicants
// and grantees, and what staff have said about recipients whose number did
// not settle it. Hollinsea's own awards are published beside them, so its
// own money can be told apart from everybody else's.
//
// Low Fellgate Youth Project has one of everything: a former name, a grant
// known only by its company number, one in euros, a year with nothing, and
// two recipients of the same name nobody has answered yet. Hollinsea Sea
// Cadets has a yes and a no to undo. Hollinsea Deaf Club has a number and
// no grants from anybody.

import { inventedIdentifier } from '../../synthetic.ts';
import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';
import {
  amountNear,
  chosenPlaces,
  funders,
  OWN_REF,
  recipientKey,
  sequence,
  thin,
  type DemoFunder,
  type OpenGrantRow,
} from './openGrants.ts';

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY);
const dateOn = (days: number) => at(days).toISOString().slice(0, 10);

const SHOWN = 'Low Fellgate Youth Project';
const ANSWERED = 'Hollinsea Sea Cadets';
const UNFUNDED = 'Hollinsea Deaf Club';

// Numbers no register has given, far from any the rest of the demo uses.
const COMPANY = inventedIdentifier('GB-COH', 999_950);
const NAMESAKE = `GB-CHC-${inventedIdentifier('GB-CHC', 99_950)}`;
const OTHER_CADETS = `GB-CHC-${inventedIdentifier('GB-CHC', 99_951)}`;

/** Which theme a group's work is for, by a word in its name. The rest are community places. */
const causes: readonly (readonly [RegExp, string])[] = [
  [/Young Carers|Youth|Scout|Cadets|Toy|Toddler|Play|Parent/, 'Children and young people'],
  [/Homework|Learning|School|Education|Library/, 'Education and skills'],
  [/Digital|Coders|Makerspace|Computer|Gaming|Robotics/, 'Digital inclusion'],
  [/Hospice|Dementia|Wellbeing|Health|Bereavement|Carers|Surgery/, 'Health and wellbeing'],
  [/Food|Larder|Credit Union|Advice|Baby Bank/, 'Poverty and cost of living'],
  [/Night Shelter|Housing|Refugee|Tenants/, 'Housing and homelessness'],
  [/Lunch|Pensioners|Men’s Shed|Men in Sheds/, 'Older people'],
  [/Disab|Deaf/, 'Disabled people'],
  [/Choir|Arts|Heritage|Theatre|Brass|Festival|Music|Dance|Film/, 'Arts, culture and heritage'],
  [
    /Football|Swim|Cricket|Bowl|Boxing|Cycling|Rowing|Climbing|Tennis|Sport|Skate/,
    'Sport and physical activity',
  ],
  [
    /Allotment|Wildlife|Energy|Garden|Orchard|Environment|Repair|Canal|Park|Tree|Bloom|Dune|Pond|Growers|Farm/,
    'Environment and climate',
  ],
];
const PLACES = 'Community places and groups';

/** What a grant for each theme says it is for, in words the theme looks for. */
const purposes: Readonly<Record<string, string>> = {
  'Children and young people': 'For work with children and young people.',
  'Education and skills': 'For education and skills, at any age.',
  'Digital inclusion': 'For people who need help with digital skills.',
  'Health and wellbeing': 'For the health and wellbeing of people nearby.',
  'Poverty and cost of living': 'For households in hardship.',
  'Housing and homelessness': 'For people who are homeless or close to it.',
  'Older people': 'For older people, and company for those on their own.',
  'Disabled people': 'For disabled people and whoever cares for them.',
  'Arts, culture and heritage': 'For arts and heritage that everybody can join in with.',
  'Sport and physical activity': 'For sport at every age and every level.',
  'Environment and climate': 'For wildlife and the local environment.',
  [PLACES]: 'For a group the whole neighbourhood uses.',
};

const titles = [
  ['Running costs', 'Rent, insurance and heating for a year.'],
  ['Core costs for three years', 'Whatever is needed to keep the doors open.'],
  ['A part-time coordinator', 'Eighteen hours a week for a year.'],
  ['New equipment', 'Replacing what has worn out.'],
  ['Volunteer training', 'Training and expenses for volunteers.'],
  ['Winter programme', 'Sessions from November to March.'],
  ['Trying something new', 'A six-month pilot, with an honest report at the end.'],
  ['A better building', 'Repairs, lighting and a ramp.'],
] as const;

/** A group Hollinsea knows, as far as another funder would. */
export interface Known {
  readonly name: string;
  readonly postcode: string;
  /** Its numbers, each with its register in front. */
  readonly ids: readonly string[];
}

const placeOf = (postcode: string) => {
  const district = postcode.split(' ')[0] ?? '';
  const region = chosenPlaces.find(([known]) => known === district)?.[1] ?? null;
  return {
    region_code: region,
    place_name: region === null ? `Postcodes in ${district}` : null,
    place_key: region === null ? `postcode ${district.toLowerCase()}` : null,
    placed_by: region === null ? null : 'recipient',
  };
};

const numbersIn = (ids: readonly string[]) => ({
  recipient_charity: ids.find((id) => /^GB-(?:CHC|SC|NIC)-/.test(id)) ?? null,
  recipient_company: ids.find((id) => id.startsWith('GB-COH-')) ?? null,
});

const funderRef = (index: number) => `XI-MADEUP-${String(index + 1).padStart(3, '0')}`;

/** What every made-up grant has that is the same. */
const plain = {
  recipient_kind: 'organisation',
  programme: null,
  subjects: null,
  currency: 'GBP',
  licence: null,
  licence_url: null,
} as const;

interface Published {
  readonly days: number;
  readonly funder: string;
  readonly pounds: number;
  readonly title: string;
  readonly description: string;
  /** How the funder wrote down who it was for. By charity number, unless it says. */
  readonly by?: 'former name' | 'company' | 'name only' | 'another number';
  readonly currency?: string;
}

/** Seven years of other people's money for the group whose application visitors open. */
const shown: readonly Published[] = [
  {
    days: -2_480,
    funder: 'Fennimere Community Foundation',
    pounds: 2_400,
    title: 'Getting started',
    description: 'Hall hire and a kettle for a new youth club on the estate.',
    by: 'former name',
  },
  {
    days: -2_190,
    funder: 'Fennimere Community Foundation',
    pounds: 3_000,
    title: 'Summer play scheme',
    description: 'Four weeks of free activities and lunches for children.',
    by: 'former name',
  },
  {
    days: -1_890,
    funder: 'Merrowdale Trust',
    pounds: 18_000,
    title: 'A youth worker, first year',
    description: 'A part-time youth worker, two evenings and one afternoon a week.',
  },
  {
    days: -1_640,
    funder: 'Fennimere Community Foundation',
    pounds: 4_500,
    title: 'Summer play scheme',
    description: 'Six weeks of free activities and lunches for children.',
  },
  {
    days: -1_570,
    funder: 'Peverdown Youth Fund',
    pounds: 9_800,
    title: 'Detached youth work',
    description: 'Two workers out on the estate on Friday nights, for young people aged 11 to 19.',
  },
  // More than two years apart, so one whole year has nothing in it, whatever the day.
  {
    days: -815,
    funder: 'Merrowdale Trust',
    pounds: 22_000,
    title: 'A youth worker, starting again',
    description: 'Bringing back the youth worker the project lost two years ago.',
  },
  {
    days: -760,
    funder: 'Wexmoor Arts Trust',
    pounds: 6_400,
    title: 'Sound desk and recording nights',
    description: 'A sound desk, and ten nights of music made by young people.',
  },
  {
    days: -640,
    funder: 'Quillhaven Foundation',
    pounds: 60_000,
    title: 'Core costs for three years',
    description: 'Rent, insurance and a manager, for a youth project with a plan.',
  },
  {
    days: -590,
    funder: 'Quillhaven Foundation',
    pounds: 7_500,
    title: 'Youth exchange',
    description: 'Ten young people to a partner youth club abroad, and ten back again.',
    currency: 'EUR',
  },
  {
    days: -455,
    funder: 'Fennimere Community Foundation',
    pounds: 4_800,
    title: 'Holiday lunches',
    description: 'A hot lunch every weekday of the school holidays, for children who need one.',
  },
  {
    days: -380,
    funder: 'Peverdown Youth Fund',
    pounds: 12_500,
    title: 'Young leaders',
    description: 'Training for young people who used to come and now help run it.',
  },
  {
    days: -300,
    funder: 'Dunnockshaw Sports Trust',
    pounds: 3_600,
    title: 'Five-a-side on Fridays',
    description: 'Football coaching and floodlights for a year.',
    by: 'company',
  },
  {
    days: -170,
    funder: 'Fennimere Community Foundation',
    pounds: 5_000,
    title: 'Summer play scheme',
    description: 'Six weeks of free activities and lunches for children.',
  },
  {
    days: -95,
    funder: 'Merrowdale Trust',
    pounds: 26_000,
    title: 'A youth worker, second year',
    description: 'A youth worker four days a week.',
  },
  {
    days: -1_120,
    funder: 'Loomsby Mill Trust',
    pounds: 1_800,
    title: 'Minibus repairs',
    description: 'New tyres and a clutch for a youth project’s minibus.',
    by: 'name only',
  },
  {
    days: -905,
    funder: 'Cwmhelyg Community Fund',
    pounds: 5_200,
    title: 'Half-term activities',
    description: 'Activities for young people in the school holidays.',
    by: 'another number',
  },
  {
    days: -410,
    funder: 'Cwmhelyg Community Fund',
    pounds: 6_100,
    title: 'Half-term activities',
    description: 'Activities for young people in the school holidays, for a second year.',
    by: 'another number',
  },
];

const answered: readonly Published[] = [
  {
    days: -1_310,
    funder: 'Quillhaven Foundation',
    pounds: 35_000,
    title: 'A new boathouse roof',
    description: 'Half the cost of a roof, for a youth group on the water.',
  },
  {
    days: -520,
    funder: 'Fennimere Community Foundation',
    pounds: 3_900,
    title: 'Lifejackets',
    description: 'Thirty lifejackets for young people learning to row.',
    by: 'name only',
  },
  {
    days: -205,
    funder: 'Peverdown Youth Fund',
    pounds: 8_000,
    title: 'Boats and training',
    description: 'Two dinghies, and instructors for young people to learn in them.',
  },
  {
    days: -730,
    funder: 'Skerrivane Foundation',
    pounds: 14_000,
    title: 'Summer camp',
    description: 'A week afloat for young people from three towns.',
    by: 'another number',
  },
];

const FORMER = 'Fellgate Estate Youth Club';

/** The grants told one by one, to a group with this name and postcode. */
function toldTo(known: Known, grants: readonly Published[], namesake: string): OpenGrantRow[] {
  const charity = known.ids.find((id) => id.startsWith('GB-CHC-')) ?? null;
  return grants.map(({ days, funder, pounds, title, description, by, currency }, index) => {
    const funderIndex = funders.findIndex(({ name }) => name === funder);
    if (funderIndex < 0) throw new Error(`The demo has no funder called ${funder}.`);
    const ref =
      by === 'name only'
        ? `360G-madeup-${String(funderIndex + 1).padStart(2, '0')}-org-${String(900 + index)}`
        : by === 'company'
          ? `GB-COH-${COMPANY}`
          : by === 'another number'
            ? namesake
            : charity;
    const name = by === 'former name' ? FORMER : known.name;
    return {
      ...plain,
      grant_ref: `360G-madeup-${recipientKey(known.name).replaceAll(' ', '-')}-${String(index + 1)}`,
      funder_ref: funderRef(funderIndex),
      funder_name: funder,
      recipient_name: name,
      recipient_ref: ref,
      title,
      description,
      currency: currency ?? 'GBP',
      amount_minor: pounds * 100,
      awarded_on: dateOn(days),
      ...placeOf(known.postcode),
      ...(by === 'another number'
        ? { region_code: funder === 'Skerrivane Foundation' ? 'S92000003' : 'W92000004' }
        : {}),
      publisher: funder,
      ...numbersIn(ref === null ? [] : [ref]),
      recipient_key: recipientKey(name),
    };
  });
}

/** A usual grant above this, in pounds, is for bigger bodies than these. */
const LARGEST = 100_000;

/** Funders that could plausibly give for this theme in this region, the local ones first. */
function possible(region: string | null, theme: string): readonly DemoFunder[] {
  const suits = funders.filter(
    ({ cause, typical }) => typical <= LARGEST && (cause === undefined || cause === theme),
  );
  const local = suits.filter(({ home }) => home !== undefined && home === region);
  return [...local, ...local, ...suits.filter(({ home }) => home === undefined)];
}

/** What other funders have published to the groups given, the same for the same groups. */
export function grantsTo(groups: readonly Known[]): OpenGrantRow[] {
  const next = sequence(877);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T;
  let nth = 0;
  return groups.flatMap((known, position) => {
    if (known.name === SHOWN) return toldTo(known, shown, NAMESAKE);
    if (known.name === ANSWERED) return toldTo(known, answered, OTHER_CADETS);
    // One in five has had nothing that anybody published.
    if (known.name === UNFUNDED || position % 5 === 4) return [];
    const { ids, name } = known;
    const place = placeOf(known.postcode);
    const meant = causes.find(([words]) => words.test(name))?.[1] ?? PLACES;
    // The gaps Hollinsea is following stay gaps.
    const theme = thin.has(`${place.region_code ?? ''} ${meant}`) ? PLACES : meant;
    const choice = possible(place.region_code, theme);
    const theirs = [pick(choice), pick(choice), pick(choice)];
    // Without a number, one funder's own id for the group is all there is.
    const count = ids.length === 0 ? 1 + (position % 2) : 1 + Math.floor(next() * next() * 9);
    return Array.from({ length: count }, (_, index) => {
      nth += 1;
      const funder = ids.length === 0 ? (theirs[0] as DemoFunder) : pick(theirs);
      const funderIndex = funders.indexOf(funder);
      const [title, detail] = pick(titles);
      const own = `360G-madeup-${String(funderIndex + 1).padStart(2, '0')}-org-${String(position + 1).padStart(4, '0')}`;
      // Some publishers put the number in the id, and some in a field beside an id of their own.
      const byField = ids.length > 0 && !ids[0]?.startsWith('GB-MPR-') && index % 3 === 2;
      return {
        ...plain,
        grant_ref: `360G-madeup-known-${String(nth).padStart(4, '0')}`,
        funder_ref: funderRef(funderIndex),
        funder_name: funder.name,
        recipient_name: name,
        recipient_ref: byField ? own : (ids[0] ?? own),
        title,
        description: `${detail} ${purposes[theme] ?? ''}`,
        amount_minor: amountNear(Math.min(funder.typical, 24_000), next),
        awarded_on: dateOn(-30 - Math.floor(next() * 2_100)),
        ...place,
        publisher: funder.name,
        ...numbersIn(ids),
        recipient_key: recipientKey(name),
      };
    });
  });
}

/** Hollinsea's own awards, as it would publish them three months on. */
async function ownAwards({ client, tenantId, tenant }: PartWriter): Promise<OpenGrantRow[]> {
  const { rows } = await client.query<{
    id: string;
    name: string;
    postcode: string;
    ids: string[];
    title: string;
    amount: string;
    currency: string;
    awarded: string;
  }>(
    `SELECT a.id, o.name, o.address_postcode AS postcode, p.title, d.currency,
            d.amount_minor::text AS amount, d.released_at::date::text AS awarded,
            ARRAY(SELECT i.scheme || '-' || i.identifier FROM party.organisation_identifier i
                   WHERE i.tenant_id = o.tenant_id AND i.organisation_id = o.id
                   ORDER BY i.scheme) AS ids
       FROM grants.decision d
       JOIN grants.application a ON a.tenant_id = d.tenant_id AND a.id = d.application_id
       JOIN grants.round r ON r.tenant_id = a.tenant_id AND r.id = a.round_id
       JOIN grants.programme p ON p.tenant_id = r.tenant_id AND p.id = r.programme_id
       JOIN party.organisation o ON o.tenant_id = a.tenant_id AND o.id = a.organisation_id
       JOIN party.party y ON y.tenant_id = o.tenant_id AND y.id = o.id
      WHERE d.tenant_id = $1 AND d.outcome = 'accepted' AND y.status = 'active'
        AND d.released_at < now() - interval '90 days' AND o.address_postcode IS NOT NULL
      ORDER BY d.released_at, a.id`,
    [tenantId],
  );
  return rows.map((row) => ({
    ...plain,
    grant_ref: `360G-hollinsea-demo-${row.id}`,
    funder_ref: OWN_REF,
    funder_name: tenant.name,
    recipient_name: row.name,
    recipient_ref: row.ids[0] ?? `360G-hollinsea-demo-org-${row.id}`,
    title: row.title,
    description: null,
    currency: row.currency,
    amount_minor: Number(row.amount),
    awarded_on: row.awarded,
    ...placeOf(row.postcode),
    publisher: tenant.name,
    ...numbersIn(row.ids),
    recipient_key: recipientKey(row.name),
  }));
}

/** What has been published to the groups Hollinsea knows, by others and by itself. */
export async function publishedToOurs(writer: PartWriter): Promise<OpenGrantRow[]> {
  const { client, tenantId, insert } = writer;
  await insert('party.organisation_identifier', {
    tenant_id: tenantId,
    organisation_id: await organisationCalled(writer, SHOWN),
    scheme: 'GB-COH',
    identifier: COMPANY,
  });
  // Everybody waiting for an answer, every grant still running, and one in three of the rest
  // that has had money. By name, so the same groups are picked each time.
  const { rows } = await client.query<Known>(
    `SELECT name, postcode, ids FROM (
       SELECT o.id, o.name, o.address_postcode AS postcode,
              ARRAY(SELECT i.scheme || '-' || i.identifier FROM party.organisation_identifier i
                     WHERE i.tenant_id = o.tenant_id AND i.organisation_id = o.id
                     ORDER BY i.scheme) AS ids,
              bool_or(d.id IS NULL
                      OR d.outcome = 'accepted' AND NOT EXISTS (
                           SELECT FROM grants.closeout c
                            WHERE c.tenant_id = a.tenant_id AND c.application_id = a.id)) AS now,
              bool_or(d.outcome = 'accepted') AS funded
         FROM party.organisation o
         JOIN party.party y ON y.tenant_id = o.tenant_id AND y.id = o.id
         JOIN grants.application a ON a.tenant_id = o.tenant_id AND a.organisation_id = o.id
         LEFT JOIN grants.decision d ON d.tenant_id = a.tenant_id AND d.application_id = a.id
        WHERE o.tenant_id = $1 AND y.status = 'active' AND a.status = 'submitted'
          AND o.address_postcode IS NOT NULL
          AND (SELECT count(*) FROM party.organisation s
                WHERE s.tenant_id = o.tenant_id AND s.name = o.name) = 1
        GROUP BY o.id, o.name, o.address_postcode, o.tenant_id
     ) known
      WHERE now OR (funded AND hashtext(name) % 3 = 0)
      ORDER BY md5(name)`,
    [tenantId],
  );
  return [...grantsTo(rows), ...(await ownAwards(writer))];
}

async function organisationCalled({ client, tenantId }: PartWriter, name: string): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    'SELECT id FROM party.organisation WHERE tenant_id = $1 AND name = $2',
    [tenantId, name],
  );
  const [found, second] = rows;
  if (found === undefined || second !== undefined) {
    throw new Error(`The demo should have one organisation called ${name}.`);
  }
  return found.id;
}

/** Which funder is Hollinsea itself, and what staff have said about names that match. */
export async function writeWhoIsWho(writer: PartWriter): Promise<void> {
  const { client, tenantId, insert, member } = writer;
  const manager = member('programme_manager');
  // Only the map's loaders and the API may read what the open data holds.
  await client.query('SET LOCAL ROLE owner_atlas_add_open_grants');
  const { rows: own } = await client.query<{ id: string }>(
    'SELECT id FROM atlas.open_funder WHERE ref = $1',
    [OWN_REF],
  );
  await client.query('RESET ROLE');
  await client.query('UPDATE atlas.setting SET own_funder_id = $2 WHERE tenant_id = $1', [
    tenantId,
    own[0]?.id,
  ]);

  const cadets = await organisationCalled(writer, ANSWERED);
  const fennimere = funders.findIndex(({ name }) => name === 'Fennimere Community Foundation');
  const stamps = [
    ['atlas.recipient_match', 'set_created_at'],
    ['atlas.recipient_match', 'set_updated_at'],
  ] as const;
  await backdated(client, stamps, async () => {
    for (const [ref, same, days] of [
      [`360G-madeup-${String(fennimere + 1).padStart(2, '0')}-org-901`, true, -24],
      [OTHER_CADETS, false, -24],
    ] as const) {
      await insert('atlas.recipient_match', {
        tenant_id: tenantId,
        organisation_id: cadets,
        recipient_ref: ref,
        recipient_key: null,
        recipient_name: ANSWERED,
        same,
        created_at: at(days),
        updated_at: at(days),
        created_by: manager,
        updated_by: manager,
      });
    }
  });
}
