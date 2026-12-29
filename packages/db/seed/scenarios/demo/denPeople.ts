// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The people around Brantmoor Digital Den, the demo's charity: its
// volunteers, its members and its contacts, so Priya opens Volunteers,
// Membership and CRM on tools a small charity has been using for a while.
//
// It is the size its profile and bids say it is (workspace.ts, bids.ts): two
// part-time staff, and eighteen volunteers, eleven of them under 25, mending
// computers beside retired IT workers and helping with classes. Connor looks
// after volunteers and members as well as writing the bids, and Priya
// approves what costs money.
//
// Nothing is drawn at random. Every date is counted from the day the seed
// runs, and every name is invented.

import { randomUUID } from 'node:crypto';

import { addDays, addMonths, todayIn } from '@pixel-scientists/domain/platform';

import { addOrganisation, addPerson, personEmail, type PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';
import { LISTS as MEMBER_LISTS } from './membership.ts';
import {
  at,
  LISTS,
  noon,
  REQUIREMENTS,
  shippedExpenseClaimWorkflow,
  STAGES,
  until,
  weekdayOf,
  type RequirementKey,
  type StageKey,
} from './volunteers.ts';

const DAY = 86_400_000;
const ZONE = 'Europe/London';
/** The Den opened its doors a little over six years ago, and has kept these records for four. */
const BEGAN = -1_400;

type Name = readonly [given: string, family: string];

const ROLES = {
  bench: {
    title: 'Repair bench volunteer',
    summary: 'Wipe, mend and test donated computers, with somebody who has done it for years.',
    description:
      'Every machine we are given is wiped, opened, mended and tested before it goes to a family. You learn by doing it beside somebody who spent a career in IT.\n\nYou do not need to know anything about computers. You need steady hands and a bit of patience. Most of our bench volunteers are under 25, and leave with a reference and a laptop they mended themselves.',
    place: 'The workshop, 3 Pit Row, Brantmoor',
    commitment: 'Two or three hours a week, after school or on a Saturday',
    status: 'open',
    places: 14,
    needs: ['reference', 'training', 'agreement'],
  },
  classes: {
    title: 'Class helper',
    summary: 'Sit beside people learning to get online, and go at their pace.',
    description:
      'Our classes are for people who have never felt at home with a computer. You sit with one or two of them and help with whatever they came for: an email to a grandchild, a job application, a form they have been putting off.\n\nWe will see your criminal record certificate before you start, and we pay for it.',
    place: 'The shopfront, 3 Pit Row, Brantmoor',
    commitment: 'Two hours a week in term time',
    status: 'open',
    places: 8,
    needs: ['reference', 'check', 'training', 'agreement'],
  },
  collections: {
    title: 'Collections driver',
    summary: 'Pick up computers from the businesses that give them to us.',
    description:
      'About twice a month, with one other person, in your own car. We pay 45p a mile. You need to be able to lift a box of laptops.',
    place: 'Brantmoor and up to 20 miles around',
    commitment: 'One Friday morning a fortnight',
    status: 'open',
    places: 4,
    needs: ['reference', 'agreement'],
  },
  schools: {
    title: 'School workshop lead',
    summary: 'Run our repair workshop in a secondary school for six weeks.',
    description: '',
    place: 'Schools in and around Brantmoor',
    commitment: '',
    status: 'draft',
    places: 2,
    needs: ['reference', 'check', 'training', 'agreement'],
  },
} as const satisfies Readonly<
  Record<
    string,
    {
      title: string;
      summary: string;
      description: string;
      place: string;
      commitment: string;
      status: 'open' | 'draft';
      places: number;
      needs: readonly RequirementKey[];
    }
  >
>;

type RoleKey = keyof typeof ROLES;

interface Volunteer {
  readonly name: Name;
  readonly roles: readonly RoleKey[];
  readonly stage: StageKey;
  /** Days from seeding to the day they applied, and the day they started. */
  readonly applied: number;
  readonly started?: number;
  readonly ended?: readonly [day: number, reason: string];
  readonly message?: string;
  readonly note?: string;
  readonly thanks?: readonly [day: number, kind: string, message: string];
  /** Something their role asks for that has run out, or is about to. */
  readonly lapses?: readonly [need: RequirementKey, day: number];
}

/** Eighteen who are active now, as the profile says, then those on the way in and those who have left. */
export const denVolunteers: readonly Volunteer[] = [
  {
    name: ['Bernard', 'Oxley'],
    roles: ['bench', 'collections'],
    stage: 'active',
    applied: -1_330,
    started: -1_310,
    note: 'Thirty-one years at the pit’s computer centre and then the council. Teaches everyone else to solder.',
    thanks: [
      -30,
      'Long service',
      'Three and a half years of Saturdays, Bernard, and not one machine sent out with a loose screw.',
    ],
  },
  {
    name: ['Sheila', 'Tweddle'],
    roles: ['bench', 'classes'],
    stage: 'active',
    applied: -1_120,
    started: -1_090,
    lapses: ['check', 19],
  },
  {
    name: ['Graham', 'Purvis'],
    roles: ['bench'],
    stage: 'active',
    applied: -900,
    started: -880,
    lapses: ['training', -9],
  },
  { name: ['Anita', 'Deol'], roles: ['classes'], stage: 'active', applied: -760, started: -728 },
  {
    name: ['Malcolm', 'Reay'],
    roles: ['collections'],
    stage: 'active',
    applied: -700,
    started: -686,
  },
  { name: ['Judith', 'Carr'], roles: ['classes'], stage: 'active', applied: -540, started: -505 },
  { name: ['Vikram', 'Sood'], roles: ['bench'], stage: 'active', applied: -410, started: -392 },
  // The eleven under 25.
  {
    name: ['Kayleigh', 'Raine'],
    roles: ['bench', 'classes'],
    stage: 'active',
    applied: -800,
    started: -780,
    note: 'Starts an apprenticeship in September. Wants to keep her Saturdays.',
    thanks: [
      -75,
      'Card or letter',
      'For showing eleven new people how to open a laptop without breaking the clips.',
    ],
  },
  { name: ['Callan', 'Stoker'], roles: ['bench'], stage: 'active', applied: -620, started: -600 },
  { name: ['Zofia', 'Nowicka'], roles: ['bench'], stage: 'active', applied: -500, started: -484 },
  { name: ['Dylan', 'Hepple'], roles: ['bench'], stage: 'active', applied: -430, started: -409 },
  {
    name: ['Aisha', 'Rahman'],
    roles: ['bench', 'classes'],
    stage: 'active',
    applied: -390,
    started: -366,
  },
  { name: ['Liam', 'Todd'], roles: ['bench'], stage: 'active', applied: -300, started: -282 },
  { name: ['Megan', 'Surtees'], roles: ['bench'], stage: 'active', applied: -240, started: -219 },
  { name: ['Tariq', 'Mahmood'], roles: ['bench'], stage: 'active', applied: -200, started: -181 },
  { name: ['Ellie', 'Wardle'], roles: ['classes'], stage: 'active', applied: -150, started: -117 },
  { name: ['Josh', 'Laverick'], roles: ['bench'], stage: 'active', applied: -95, started: -74 },
  { name: ['Grace', 'Okoro'], roles: ['bench'], stage: 'active', applied: -60, started: -39 },
  // On the way in.
  {
    name: ['Reece', 'Coates'],
    roles: ['bench'],
    stage: 'applied',
    applied: -1,
    message:
      'My cousin did this last year and got an apprenticeship out of it. I can do Saturdays.',
  },
  {
    name: ['Pauline', 'Hesketh'],
    roles: ['classes'],
    stage: 'applied',
    applied: -5,
    message:
      'I came to the Tuesday class in the spring and now I do all my own shopping online. I would like to help the next ones.',
  },
  {
    name: ['Darren', 'Yeats'],
    roles: ['collections'],
    stage: 'chat',
    applied: -12,
    message: 'I have an estate car and Fridays off.',
  },
  {
    name: ['Hana', 'Lindqvist'],
    roles: ['classes'],
    stage: 'checks',
    applied: -26,
    message:
      'I taught French for years, so I am used to people being nervous about getting it wrong.',
  },
  // Gone on to other things.
  {
    name: ['Jamie', 'Bulmer'],
    roles: ['bench'],
    stage: 'finished',
    applied: -870,
    started: -850,
    ended: [-210, 'Work or study'],
  },
  {
    name: ['Sana', 'Iqbal'],
    roles: ['bench'],
    stage: 'finished',
    applied: -690,
    started: -671,
    ended: [-120, 'Work or study'],
  },
  {
    name: ['Eric', 'Dodds'],
    roles: ['collections'],
    stage: 'finished',
    applied: -1_200,
    started: -1_185,
    ended: [-330, 'Health or caring'],
  },
];

/** Every week, but over Christmas. 0 is Sunday. */
const ROTAS = [
  { role: 'bench', weekday: 6, from: '10:00', to: '13:00', places: 6 },
  { role: 'bench', weekday: 3, from: '16:30', to: '18:30', places: 4 },
  { role: 'classes', weekday: 2, from: '10:00', to: '12:00', places: 3 },
  { role: 'collections', weekday: 5, from: '09:30', to: '12:00', places: 2, fortnightly: true },
] as const;
const WEEKS: readonly [first: number, last: number] = [-53, 6];

interface Claim {
  readonly who: string;
  readonly status: 'claimed' | 'asked' | 'paid';
  readonly made: number;
  readonly kind: 'Mileage' | 'Public transport' | 'Materials';
  readonly detail: string;
  /** Miles, or pence. */
  readonly amount: number;
}

const CLAIMS: readonly Claim[] = [
  {
    who: 'Malcolm Reay',
    status: 'claimed',
    made: -2,
    kind: 'Mileage',
    detail: 'Collection from Fellgate Finance, there and back',
    amount: 22,
  },
  {
    who: 'Sheila Tweddle',
    status: 'asked',
    made: -5,
    kind: 'Materials',
    detail: 'Two packs of screwdriver bits for the bench',
    amount: 1_398,
  },
  {
    who: 'Megan Surtees',
    status: 'asked',
    made: -8,
    kind: 'Public transport',
    detail: 'Bus from Edderby, four Saturdays',
    amount: 1_600,
  },
  ...Array.from({ length: 9 }, (_, index): Claim => ({
    who: index % 2 === 0 ? 'Malcolm Reay' : 'Bernard Oxley',
    status: 'paid',
    made: -36 - index * 29,
    kind: 'Mileage',
    detail: 'A month of collections',
    amount: 38 + ((index * 17) % 40),
  })),
];
const MILE = 45;

const GRADES = {
  member: {
    name: 'Member',
    who: 'person',
    summary:
      'For anyone who lives or works in or near Brantmoor. You can vote at our annual meeting.',
    price: 500,
  },
  friend: {
    name: 'Friend of the Den',
    who: 'person',
    summary: 'For people who want to help pay for the next laptop, wherever they live.',
    price: 2_400,
  },
  business: {
    name: 'Local business',
    who: 'organisation',
    summary: 'For businesses that stand behind us. We put your name in the window.',
    price: 9_000,
  },
} as const;

type GradeKey = keyof typeof GRADES;

/** Members who are not volunteers, by grade. Nine volunteers are members too. */
const MEMBERS: readonly (readonly [GradeKey, readonly Name[]])[] = [
  [
    'member',
    [
      ['Dorothy', 'Nattrass'],
      ['Ken', 'Blenkinsop'],
      ['Maria', 'Fonseca'],
      ['Trevor', 'Gill'],
      ['Yasmin', 'Begum'],
      ['Alan', 'Proudlock'],
      ['Susan', 'Heslop'],
      ['Peter', 'Kowalczyk'],
      ['Irene', 'Charlton'],
      ['Dev', 'Patel'],
      ['Lorraine', 'Swinburne'],
      ['Moses', 'Adeyemi'],
      ['Carol', 'Ridley'],
      ['Ian', 'Featherstone'],
      ['Ngozi', 'Eze'],
      ['Bill', 'Hindmarsh'],
      ['Teresa', 'Quigley'],
      ['Stuart', 'Longstaff'],
      ['Wendy', 'Ayre'],
      ['Omar', 'Haddad'],
    ],
  ],
  [
    'friend',
    [
      ['Rosalind', 'Pemberton'],
      ['Hugh', 'Dalgleish'],
      ['Catherine', 'Nye'],
      ['Samuel', 'Osei'],
      ['Frances', 'Whitelock'],
      ['Neil', 'Garside'],
      ['Eleanor', 'Vance'],
      ['Douglas', 'Imrie'],
    ],
  ],
];

/** Two things members can come to. Both are free. */
const EVENTS = [
  [
    'Open bench evening',
    'workshop',
    17,
    ['18:00', '20:00'],
    'The workshop, 3 Pit Row, Brantmoor',
    'Bring something that has stopped working and mend it with us.',
  ],
  [
    'Annual meeting',
    'other',
    52,
    ['18:30', '20:00'],
    'Brantmoor Library, Chapel Street',
    'The year’s accounts, two trustees to elect, and tea.',
  ],
] as const;

interface Contact {
  readonly name: string;
  readonly legalForm: string;
  readonly address: readonly [line: string, town: string, postcode: string];
  readonly person: Name;
  /** What it is to the Den. */
  readonly as: 'gives' | 'sends' | 'hosts' | 'funds';
  readonly member?: boolean;
  readonly log: readonly (readonly [
    kind: 'note' | 'call' | 'meeting' | 'email',
    day: number,
    by: 'priya' | 'connor',
    words: string,
  ])[];
  readonly task?: readonly [title: string, due: number, who: 'priya' | 'connor', detail: string];
}

const KINDS = {
  gives: 'Computer donor',
  sends: 'Referral partner',
  hosts: 'Room host',
  funds: 'Funder',
} as const;

export const denContacts: readonly Contact[] = [
  {
    name: 'Fellgate Finance',
    legalForm: 'other',
    address: ['Unit 4, Fellgate Park', 'Low Fellgate', 'NF3 7AB'],
    person: ['Martin', 'Ashcroft'],
    as: 'gives',
    member: true,
    log: [
      [
        'meeting',
        -320,
        'priya',
        'Showed Martin round the workshop. He will ask what happens to their old laptops.',
      ],
      [
        'email',
        -96,
        'priya',
        'Sent the wiping certificates for the last 24 machines. Their auditor needs them.',
      ],
      [
        'call',
        -6,
        'priya',
        'They change every laptop in the spring: about 60. Wants to know how many we can take at once.',
      ],
    ],
    task: [
      'Tell Martin how many laptops we can take',
      4,
      'priya',
      'About 60 in the spring. Ask Bernard how many the bench can get through in a month.',
    ],
  },
  {
    name: 'Coastline Community Bank',
    legalForm: 'other',
    address: ['18 Market Place', 'Brantmoor', 'NF3 1QD'],
    person: ['Leanne', 'Forster'],
    as: 'gives',
    member: true,
    log: [
      ['email', -180, 'connor', 'Fifteen desktops ready to collect from the Market Place branch.'],
      ['note', -44, 'connor', 'Leanne has offered two of her team for a day in June.'],
    ],
  },
  {
    name: 'Harker and Sons Joinery',
    legalForm: 'other',
    address: ['The Old Station Yard', 'Brantmoor', 'NF3 4RT'],
    person: ['Tom', 'Harker'],
    as: 'gives',
    member: true,
    log: [['call', -61, 'priya', 'Tom is making us a second workbench, at the price of the wood.']],
  },
  {
    name: 'Brantmoor Library',
    legalForm: 'public_body',
    address: ['Chapel Street', 'Brantmoor', 'NF3 1AA'],
    person: ['Ruth', 'Emmerson'],
    as: 'hosts',
    log: [
      [
        'meeting',
        -130,
        'priya',
        'Agreed Thursday mornings in the reading room while they are closed to the public.',
      ],
      ['email', -15, 'priya', 'Ruth asks whether we want the room again after Easter.'],
    ],
    task: [
      'Book the reading room after Easter',
      9,
      'priya',
      'Thursday mornings, as now. Ruth needs to know by the end of the month.',
    ],
  },
  {
    name: 'Pit Row Surgery',
    legalForm: 'other',
    address: ['11 Pit Row', 'Brantmoor', 'NF3 2LT'],
    person: ['Sunita', 'Mehta'],
    as: 'sends',
    log: [
      [
        'meeting',
        -88,
        'connor',
        'Sunita will hand out our card to people who cannot use the booking app.',
      ],
      ['note', -21, 'connor', 'Seven people came from the surgery last month.'],
    ],
  },
  {
    name: 'Brantmoor Jobcentre',
    legalForm: 'public_body',
    address: ['2 Colliery Road', 'Edderby Colliery', 'NF4 1SW'],
    person: ['Craig', 'Lomas'],
    as: 'sends',
    log: [
      [
        'call',
        -37,
        'connor',
        'Craig can pay bus fares for anyone he sends us. We have to ask him first.',
      ],
    ],
  },
  {
    name: 'Edderby Academy',
    legalForm: 'company_limited_by_guarantee',
    address: ['Colliery Road', 'Edderby Colliery', 'NF4 1TB'],
    person: ['Helen', 'Marr'],
    as: 'sends',
    log: [
      [
        'meeting',
        -52,
        'priya',
        'Helen wants the repair workshop in school for a half term. Needs somebody to lead it.',
      ],
      ['email', -11, 'priya', 'Sent the outline and what it would cost.'],
    ],
    task: [
      'Ring Helen about the school workshop',
      -2,
      'priya',
      'She has had the outline for a week. If she says yes, publish the workshop lead role.',
    ],
  },
  {
    name: 'Low Fellgate Food Hall',
    legalForm: 'unincorporated_group',
    address: ['The Old Co-op, Front Street', 'Low Fellgate', 'NF3 6PU'],
    person: ['Janice', 'Boyd'],
    as: 'sends',
    log: [
      ['note', -74, 'connor', 'We fixed their till laptop. Janice tells everyone who will listen.'],
    ],
  },
];

/** Written into the Den's own workspace, the tenant already set (workspace.ts). */
export async function writeDenPeople(den: PartWriter): Promise<void> {
  const { client, insert, tenant, tenantId } = den;
  const today = todayIn(ZONE);
  const day = (offset: number) => addDays(today, offset);
  const priya = den.member('tenant_admin');
  const connor = den.member('bid_manager');
  const who = { priya, connor };
  const made = (offset: number, by = connor) => ({
    created_at: noon(day(offset)),
    created_by: by,
    updated_at: noon(day(offset)),
    updated_by: by,
  });
  const once = (offset: number, by = connor) => ({
    created_at: noon(day(offset)),
    created_by: by,
  });
  const known = <K>(ids: ReadonlyMap<K, string>, key: K): string => {
    const id = ids.get(key);
    if (id === undefined) throw new Error(`The demo's charity has no ${String(key)}.`);
    return id;
  };

  // In a charity of two, the bid writer looks after volunteers and members too,
  // and whoever runs it keeps up with the businesses and partners it knows.
  for (const [member, roles] of [
    [connor, ['volunteer_coordinator', 'membership_manager']],
    [priya, ['fundraiser']],
  ] as const) {
    await client.query('UPDATE app.membership SET roles = roles || $2::text[] WHERE id = $1', [
      member,
      roles,
    ]);
  }

  const { rows: stamps } = await client.query<{ name: string; trigger: string }>(
    `SELECT DISTINCT n.nspname || '.' || c.relname AS name, t.tgname AS trigger
       FROM pg_trigger t
       JOIN pg_class c ON c.oid = t.tgrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname IN ('volunteers', 'membership')
        AND t.tgname IN ('set_created_at', 'set_updated_at')
      ORDER BY 1, 2`,
  );
  await backdated(
    client,
    [
      ...stamps.map(({ name, trigger }) => [name, trigger] as const),
      ['volunteers.expense_item', 'check_item_change'],
      ['app.workflow_definition', 'set_created_at'],
      ['app.workflow_definition', 'check_workflow_definition'],
      ['app.workflow_definition_version', 'set_created_at'],
      ['app.workflow_definition_version', 'check_workflow_definition_version'],
      ['app.approval_request', 'check_approval_request'],
      ['app.approval_decision', 'check_approval_decision'],
    ],
    async () => {
      const people = await writeVolunteering();
      const businesses = await writeContacts();
      await writeMembers(people, businesses);
      // As writeVolunteers(): checked now, before the triggers are put back.
      await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      await client.query('SET CONSTRAINTS ALL DEFERRED');
    },
  );

  /** The volunteers, by their whole name: each one's person. */
  async function writeVolunteering(): Promise<Map<string, string>> {
    await insert('volunteers.setting', {
      tenant_id: tenantId,
      intro:
        'Volunteers mend nearly every computer we give away. Come and learn how, or help somebody use one.',
      ...made(BEGAN, priya),
    });
    const stages = new Map<StageKey, string>();
    for (const [position, [key, name, kind, gate, words]] of STAGES.entries()) {
      const row = { name, kind, gate, portal_words: words, position };
      stages.set(
        key,
        await insert('volunteers.stage', { tenant_id: tenantId, ...row, ...made(BEGAN, priya) }),
      );
    }
    const needs = new Map<RequirementKey, string>();
    for (const [position, need] of REQUIREMENTS.entries()) {
      needs.set(
        need.key,
        await insert('volunteers.requirement', {
          tenant_id: tenantId,
          name: need.name,
          kind: need.kind,
          guidance: need.guidance,
          levels: need.levels,
          quantity: need.key === 'reference' ? 1 : need.quantity,
          valid_months: need.months,
          position,
          ...made(BEGAN, priya),
        }),
      );
    }
    const items = new Map<string, string>();
    for (const [position, [list, name, unit, rate]] of LISTS.entries()) {
      items.set(
        name,
        await insert('volunteers.list_item', {
          tenant_id: tenantId,
          list,
          name,
          unit,
          rate_minor: rate,
          currency: rate === null ? null : 'GBP',
          position,
          ...made(BEGAN, priya),
        }),
      );
    }
    const roles = new Map<RoleKey, string>();
    for (const key of Object.keys(ROLES) as RoleKey[]) {
      const { needs: asked, ...role } = ROLES[key];
      const draft = role.status === 'draft';
      const since = draft ? -11 : BEGAN + 5;
      const id = await insert('volunteers.role', {
        tenant_id: tenantId,
        ...role,
        lead_id: draft ? null : connor,
        opened_at: draft ? null : noon(day(since)),
        ...made(since),
      });
      roles.set(key, id);
      for (const need of asked) {
        await insert('volunteers.role_requirement', {
          tenant_id: tenantId,
          role_id: id,
          requirement_id: known(needs, need),
          ...once(since),
        });
      }
    }

    const persons = new Map<string, string>();
    const volunteers = new Map<string, string>();
    for (const [index, each] of denVolunteers.entries()) {
      const name = each.name.join(' ');
      const personId = await addPerson(
        den,
        each.name,
        personEmail(tenant, 'volunteers', each.name),
      );
      persons.set(name, personId);
      const id = await insert('volunteers.volunteer', {
        tenant_id: tenantId,
        person_id: personId,
        since_on: day(each.applied),
        left_on: each.ended === undefined ? null : day(each.ended[0]),
        leaving_reason_id: each.ended === undefined ? null : known(items, each.ended[1]),
        note: each.note ?? '',
        ...made(each.applied),
      });
      volunteers.set(name, id);
      for (const role of each.roles) {
        const involvementId = await insert('volunteers.involvement', {
          tenant_id: tenantId,
          volunteer_id: id,
          role_id: known(roles, role),
          stage_id: known(stages, each.stage),
          source: index % 3 === 0 ? 'staff' : 'portal',
          message: each.message ?? '',
          started_on: each.started === undefined ? null : day(each.started),
          ended_on: each.ended === undefined ? null : day(each.ended[0]),
          ...made(each.applied),
        });
        const way: (readonly [StageKey, number])[] = [['applied', each.applied]];
        if (each.stage !== 'applied') way.push(['chat', each.applied + 4]);
        if (each.stage === 'checks' || each.started !== undefined) {
          way.push(['checks', each.applied + 9]);
        }
        if (each.started !== undefined) way.push(['active', each.started]);
        if (each.ended !== undefined) way.push([each.stage, each.ended[0]]);
        for (const [place, [stage, on]] of way.entries()) {
          const from = way[place - 1];
          await insert('volunteers.stage_move', {
            tenant_id: tenantId,
            involvement_id: involvementId,
            from_stage_id: from === undefined ? null : known(stages, from[0]),
            to_stage_id: known(stages, stage),
            note: '',
            ...once(on),
          });
        }
      }
      // What their roles ask for: seen before they started, and again each time it ran out.
      const asked = new Set(each.roles.flatMap((role) => [...ROLES[role].needs]));
      const waiting = each.stage === 'checks';
      for (const need of REQUIREMENTS) {
        if (!asked.has(need.key) || (each.started === undefined && !waiting)) continue;
        const here = !waiting || need.key === 'reference';
        let seen = waiting ? -8 : (each.started ?? 0) - 3;
        if (need.months !== null && here) {
          const lasts = Math.round(need.months * 30.44);
          while (seen + lasts < 40 && each.ended === undefined) seen += lasts - 25;
          if (each.lapses?.[0] === need.key) seen = each.lapses[1] - lasts;
        }
        await insert('volunteers.evidence', {
          tenant_id: tenantId,
          volunteer_id: id,
          requirement_id: known(needs, need.key),
          status: here ? 'seen' : 'asked',
          level: need.key === 'check' && here ? 'Enhanced' : '',
          detail: '',
          seen_on: here ? day(Math.min(seen, 0)) : null,
          seen_by: here ? connor : null,
          expires_on:
            here && need.months !== null ? until(day(Math.min(seen, 0)), need.months) : null,
          ...made(here ? Math.min(seen, 0) : -7),
        });
      }
      if (each.thanks !== undefined) {
        const [on, kind, message] = each.thanks;
        await insert('volunteers.thanks', {
          tenant_id: tenantId,
          volunteer_id: id,
          kind_id: known(items, kind),
          given_on: day(on),
          message,
          ...made(on),
        });
      }
    }

    for (const [pattern, rota] of ROTAS.entries()) {
      const seriesId = randomUUID();
      const roleId = known(roles, rota.role);
      for (let week = WEEKS[0]; week <= WEEKS[1]; week += 1) {
        if ('fortnightly' in rota && week % 2 !== 0) continue;
        const offset = week * 7 + ((rota.weekday - weekdayOf(today) + 7) % 7);
        const on = day(offset);
        const starts = at(on, rota.from);
        const ends = at(on, rota.to);
        const closed = on.slice(5) >= '12-24' || on.slice(5) <= '01-02';
        const shiftId = await insert('volunteers.shift', {
          tenant_id: tenantId,
          role_id: roleId,
          series_id: seriesId,
          starts_at: starts,
          ends_at: ends,
          place: ROLES[rota.role].place,
          note: '',
          places: rota.places,
          status: closed ? 'cancelled' : 'planned',
          ...made(offset < 0 ? offset - 28 : -10),
        });
        if (closed) continue;
        const free = denVolunteers.filter(
          ({ roles: theirs, started, ended }) =>
            theirs.some((role) => role === rota.role) &&
            started !== undefined &&
            started <= Math.min(offset, 0) &&
            (ended?.[0] ?? 1_000) > offset,
        );
        // One short some weeks, and thinner the further ahead it is.
        const short = (week * 7 + pattern * 3 + 700) % 4 === 0 ? 1 : 0;
        const ahead = offset > 21 ? 2 : offset > 7 ? 1 : 0;
        const wanted = Math.min(Math.max(rota.places - short - ahead, 0), free.length);
        for (let place = 0; place < wanted; place += 1) {
          const volunteer = free[(Math.abs(week) * rota.places + place) % free.length];
          if (volunteer === undefined) continue;
          const volunteerId = known(volunteers, volunteer.name.join(' '));
          // Who came to the latest shifts has still to be written down.
          const recorded = ends.getTime() < Date.now() && offset < -4;
          const missed = recorded && (Math.abs(week) + place) % 17 === 9;
          const bookingId = await insert('volunteers.booking', {
            tenant_id: tenantId,
            shift_id: shiftId,
            volunteer_id: volunteerId,
            status: missed ? 'missed' : recorded ? 'attended' : 'booked',
            source: place % 3 === 2 ? 'staff' : 'portal',
            ...made(Math.min(offset, 0) - 5 - place),
          });
          if (!recorded || missed) continue;
          const settled = new Date(ends.getTime() + 20 * 3_600_000);
          await insert('volunteers.hours', {
            tenant_id: tenantId,
            volunteer_id: volunteerId,
            role_id: roleId,
            booking_id: bookingId,
            worked_on: on,
            minutes: (ends.getTime() - starts.getTime()) / 60_000,
            status: 'confirmed',
            decided_at: settled,
            decided_by: connor,
            created_at: settled,
            created_by: connor,
            updated_at: settled,
            updated_by: connor,
          });
        }
      }
    }
    // Hours two of them logged for themselves, still to confirm.
    const logged = [
      ['Kayleigh Raine', 'bench', -3, 90, 'Stayed on to finish the six laptops for the academy.'],
      ['Judith Carr', 'classes', -4, 60, 'Wrote the handout on spotting scam texts.'],
    ] as const;
    for (const [name, role, on, minutes, note] of logged) {
      await insert('volunteers.hours', {
        tenant_id: tenantId,
        volunteer_id: known(volunteers, name),
        role_id: known(roles, role),
        worked_on: day(on),
        minutes,
        note,
        status: 'logged',
        ...made(on),
      });
    }
    await writeClaims(volunteers, items);
    return persons;
  }

  /** Expense claims: Connor checks them, and Priya approves. */
  async function writeClaims(
    volunteers: ReadonlyMap<string, string>,
    items: ReadonlyMap<string, string>,
  ) {
    const { key } = shippedExpenseClaimWorkflow;
    const definitionId = await insert('app.workflow_definition', {
      tenant_id: tenantId,
      key,
      ...once(-400, priya),
    });
    const versionId = await insert('app.workflow_definition_version', {
      tenant_id: tenantId,
      definition_id: definitionId,
      version: 1,
      document: JSON.stringify(shippedExpenseClaimWorkflow),
      ...once(-400, priya),
    });
    for (const claim of CLAIMS) {
      const miles = claim.kind === 'Mileage';
      const total = miles ? claim.amount * MILE : claim.amount;
      const paid = claim.status === 'paid';
      const checked = noon(day(claim.made + 1));
      const decided = noon(day(claim.made + 3));
      const kept = new Date(decided.getTime() + 2_555 * DAY);
      let requestId: string | null = null;
      if (claim.status !== 'claimed') {
        requestId = await insert('app.approval_request', {
          tenant_id: tenantId,
          definition_version_id: versionId,
          definition_key: key,
          step_id: 'approve_claim',
          required_approvals: 1,
          status: paid ? 'approved' : 'pending',
          requested_by: connor,
          requested_at: checked,
          closed_by: paid ? priya : null,
          closed_at: paid ? decided : null,
          updated_at: paid ? decided : checked,
          retain_until: paid ? kept : null,
        });
        if (paid) {
          await insert('app.approval_decision', {
            tenant_id: tenantId,
            request_id: requestId,
            decided_by: priya,
            outcome: 'approve',
            decided_at: decided,
            retain_until: kept,
          });
        }
      }
      const paidOn = day(claim.made + 7);
      const claimId = await insert('volunteers.expense_claim', {
        tenant_id: tenantId,
        volunteer_id: known(volunteers, claim.who),
        status: claim.status,
        currency: 'GBP',
        total_minor: total,
        approval_request_id: requestId,
        paid_on: paid ? paidOn : null,
        paid_by: paid ? connor : null,
        paid_reference: paid ? `VOL ${paidOn.slice(0, 7)}` : '',
        ...made(claim.made),
      });
      await insert('volunteers.expense_item', {
        tenant_id: tenantId,
        claim_id: claimId,
        kind_id: known(items, claim.kind),
        position: 0,
        spent_on: day(claim.made - 1),
        detail: claim.detail,
        quantity: miles ? claim.amount : null,
        amount_minor: total,
        receipt_seen: claim.status !== 'claimed' && !miles,
        ...once(claim.made),
      });
    }
  }

  /** Who the Den knows: the businesses that are members too, with the person to write to. */
  async function writeContacts(): Promise<{ id: string; contact: string }[]> {
    const { rows: self } = await client.query<{ id: string }>(
      `SELECT id FROM party.organisation WHERE tenant_id = $1 AND name = $2`,
      [tenantId, tenant.name],
    );
    const denId =
      self[0]?.id ??
      (await addOrganisation(den, {
        name: tenant.name,
        legalForm: 'charitable_incorporated_organisation',
        addressLine1: '3 Pit Row',
        town: 'Brantmoor',
        postcode: 'NF3 2LT',
      }));
    const kinds = new Map<Contact['as'], string>();
    for (const [key, label] of Object.entries(KINDS) as [Contact['as'], string][]) {
      kinds.set(
        key,
        await insert('crm.relationship_kind', {
          tenant_id: tenantId,
          label,
          from_kind: 'organisation',
          created_by: priya,
          updated_by: priya,
        }),
      );
    }
    const relate = (from: string, as: Contact['as'], since: number) =>
      insert('crm.relationship', {
        tenant_id: tenantId,
        kind: 'custom',
        custom_kind_id: known(kinds, as),
        from_party_id: from,
        from_kind: 'organisation',
        to_party_id: denId,
        to_kind: 'organisation',
        starts_on: day(since),
        created_by: priya,
        updated_by: priya,
      });
    const speaksFor = (person: string, organisation: string) =>
      insert('party.relationship', {
        tenant_id: tenantId,
        type: 'contact_for',
        subject_id: person,
        subject_kind: 'person',
        object_id: organisation,
        object_kind: 'organisation',
      });

    const businesses: { id: string; contact: string }[] = [];
    for (const each of denContacts) {
      const [addressLine1, town, postcode] = each.address;
      const id = await addOrganisation(den, {
        name: each.name,
        legalForm: each.legalForm,
        addressLine1,
        town,
        postcode,
      });
      const contact = await addPerson(
        den,
        each.person,
        personEmail(tenant, 'contacts', each.person),
      );
      await speaksFor(contact, id);
      if (each.member === true) businesses.push({ id, contact });
      await relate(id, each.as, Math.min(...each.log.map(([, on]) => on)) - 30);
      for (const [kind, on, by, summary] of each.log) {
        await insert('crm.interaction', {
          tenant_id: tenantId,
          party_id: id,
          kind,
          occurred_at: at(day(on), kind === 'meeting' ? '10:30' : '14:15'),
          source_module: 'crm',
          summary,
          recorded_by: who[by],
        });
      }
      if (each.task === undefined) continue;
      const [title, due, doer, detail] = each.task;
      const taskId = await insert('app.task', {
        tenant_id: tenantId,
        title,
        detail,
        assignee_id: who[doer],
        due_on: day(due),
        created_by: who[doer],
        updated_by: who[doer],
      });
      await insert('crm.organisation_task', {
        tenant_id: tenantId,
        task_id: taskId,
        organisation_id: id,
      });
    }

    // The funder that has given to them, so its record in CRM shows the bids too.
    const funder = await addOrganisation(den, {
      name: 'Hollinsea Community Foundation',
      legalForm: 'charitable_incorporated_organisation',
      addressLine1: 'Harbour Street',
      town: 'Hollinsea',
      postcode: 'NF1 1AA',
    });
    await relate(funder, 'funds', -900);
    await client.query(
      'UPDATE finder.funder SET organisation_id = $2 WHERE tenant_id = $1 AND name = $3',
      [tenantId, funder, 'Hollinsea Community Foundation'],
    );
    await insert('crm.interaction', {
      tenant_id: tenantId,
      party_id: funder,
      kind: 'call',
      occurred_at: at(day(-19), '11:00'),
      source_module: 'crm',
      summary: 'Callum says the yearly check is on its way, and to ask him if anything is unclear.',
      recorded_by: priya,
    });
    return businesses;
  }

  /** Members, each with a year at a time since they joined. */
  async function writeMembers(
    volunteers: ReadonlyMap<string, string>,
    businesses: readonly { readonly id: string; readonly contact: string }[],
  ) {
    const helpers = denVolunteers.filter((_, index) => index < 18 && index % 2 === 0);
    const rows: {
      readonly grade: GradeKey;
      readonly party: string;
      readonly contact?: string;
    }[] = helpers.map(({ name }) => ({
      grade: 'member',
      party: known(volunteers, name.join(' ')),
    }));
    for (const [grade, names] of MEMBERS) {
      for (const name of names) {
        const party = await addPerson(den, name, personEmail(tenant, 'members', name));
        rows.push({ grade, party });
      }
    }
    for (const { id, contact } of businesses) rows.push({ grade: 'business', party: id, contact });

    await insert('membership.setting', {
      tenant_id: tenantId,
      currency: 'GBP',
      intro:
        'The Den belongs to its members. They choose the trustees and tell us what to do next.',
      pay_words: `Pay by bank transfer to ${tenant.name}, sort code 00-99-02, account 87654321, or with cash at the counter.`,
      number_prefix: 'D',
      next_number: 101 + rows.length,
      directory: 'off',
      development: false,
      ...made(BEGAN, priya),
    });
    const grades = new Map<GradeKey, string>();
    for (const [position, key] of (Object.keys(GRADES) as GradeKey[]).entries()) {
      const { name, who: whom, summary, price } = GRADES[key];
      grades.set(
        key,
        await insert('membership.grade', {
          tenant_id: tenantId,
          name,
          who: whom,
          summary,
          price_minor: price,
          joining_minor: 0,
          months: 12,
          open: true,
          position,
          ...made(BEGAN, priya),
        }),
      );
    }
    const items = new Map<string, string>();
    for (const [list, names] of Object.entries(MEMBER_LISTS)) {
      if (list === 'interest' || list === 'activity_kind') continue;
      for (const [position, name] of names.entries()) {
        const row = { tenant_id: tenantId, list, name, position };
        items.set(name, await insert('membership.list_item', { ...row, ...made(BEGAN, priya) }));
      }
    }

    for (const [index, row] of rows.entries()) {
      const { name, price } = GRADES[row.grade];
      const gradeId = known(grades, row.grade);
      const joined = -25 - ((index * 211) % 1_150);
      // Two let it go, and have been marked as having left.
      const left = index === 13 || index === 27;
      const id = await insert('membership.member', {
        tenant_id: tenantId,
        ...(row.contact === undefined ? { person_id: row.party } : { organisation_id: row.party }),
        number: `D${String(101 + index)}`,
        status: left ? 'left' : 'member',
        grade_id: gradeId,
        joined_on: day(joined),
        ended_on: left ? addDays(addMonths(day(joined), 12), -1) : null,
        leaving_reason_id: left ? known(items, 'Moved away') : null,
        ...made(joined),
      });
      if (row.contact !== undefined) {
        await insert('membership.contact', {
          tenant_id: tenantId,
          member_id: id,
          person_id: row.contact,
          ...once(joined),
        });
      }
      await insert('membership.application', {
        tenant_id: tenantId,
        member_id: id,
        kind: 'join',
        grade_id: gradeId,
        source: index % 3 === 0 ? 'portal' : 'staff',
        status: 'accepted',
        decided_at: noon(day(joined)),
        decided_by: connor,
        ...made(joined),
      });
      for (let turn = 0; ; turn += 1) {
        const startsOn = addMonths(day(joined), turn * 12);
        if (startsOn > day(45) || (left && turn > 0)) break;
        const endsOn = addDays(addMonths(startsOn, 12), -1);
        const begun = startsOn <= today;
        // Renewing now: asked for, and not yet paid. A few who began lately still owe.
        const owes = !begun || (startsOn > day(-60) && index % 3 === 1);
        const termId = begun
          ? await insert('membership.term', {
              tenant_id: tenantId,
              member_id: id,
              grade_id: gradeId,
              starts_on: startsOn,
              ends_on: endsOn,
              created_at: noon(startsOn),
              created_by: connor,
              updated_at: noon(startsOn),
              updated_by: connor,
            })
          : null;
        const askedOn = turn === 0 ? startsOn : addDays(startsOn, -45);
        const paidOn = addDays(askedOn, 2 + ((index * 7 + turn) % 20));
        const settled = !owes && paidOn <= today;
        const asked = {
          created_at: noon(askedOn),
          created_by: turn === 0 ? connor : null,
          updated_by: turn === 0 ? connor : null,
        };
        const chargeId = await insert('membership.charge', {
          tenant_id: tenantId,
          member_id: id,
          kind: 'subscription',
          words: `${name} subscription`,
          amount_minor: price,
          currency: 'GBP',
          due_on: turn === 0 ? addDays(startsOn, 30) : startsOn,
          status: settled ? 'paid' : 'open',
          settled_on: settled ? paidOn : null,
          grade_id: gradeId,
          covers_from: startsOn,
          covers_to: endsOn,
          term_id: termId,
          ...asked,
          updated_at: noon(settled ? paidOn : askedOn),
        });
        if (!settled) continue;
        await insert('membership.payment', {
          tenant_id: tenantId,
          charge_id: chargeId,
          amount_minor: price,
          kind: 'payment',
          paid_on: paidOn,
          method_id: known(items, index % 3 === 0 ? 'Cash' : 'Bank transfer'),
          created_at: noon(paidOn),
          created_by: connor,
          updated_at: noon(paidOn),
        });
      }
    }

    for (const [title, kind, on, times, place, description] of EVENTS) {
      const eventId = await insert('engage.event', {
        tenant_id: tenantId,
        title,
        kind,
        starts_on: day(on),
        place,
        description,
        created_by: connor,
        updated_by: connor,
      });
      await insert('membership.event', {
        tenant_id: tenantId,
        event_id: eventId,
        starts_time: times[0],
        ends_time: times[1],
        open: true,
        price_minor: 0,
        ...made(-9),
      });
    }

    const joining = [
      [
        ['Colette', 'Marsden'],
        'member',
        -1,
        'I came for the Tuesday class and stayed for the tea.',
      ],
      [
        ['Anthony', 'Blyth'],
        'friend',
        -3,
        'You mended my mother’s laptop and would not take a penny.',
      ],
    ] as const;
    for (const [name, grade, sent, message] of joining) {
      const id = await insert('membership.member', {
        tenant_id: tenantId,
        person_id: await addPerson(den, name, personEmail(tenant, 'members', name)),
        status: 'applying',
        grade_id: known(grades, grade),
        ...made(sent),
      });
      await insert('membership.application', {
        tenant_id: tenantId,
        member_id: id,
        kind: 'join',
        grade_id: known(grades, grade),
        source: 'portal',
        message,
        status: 'waiting',
        ...made(sent),
      });
    }
  }
}
