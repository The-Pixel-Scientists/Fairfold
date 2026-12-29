// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's volunteers (#371), so Volunteers opens on a tool in use:
// five roles, about fifty people from first application to finished, what was
// seen for each and when it lapses, a year of weekly shifts with who came,
// the hours they gave, expense claims at every step, and thanks sent.
//
// Jordan Heslop, whom a visitor to the demo can sign in as, is a volunteer
// too, as well as running a charity the foundation funds: one person, one
// record, in two tools.
//
// Nothing is drawn at random, so two seeds on one day are the same. Every
// date is counted from the day the seed runs, and every name is invented.
// No row says what any check found: only that it was seen, when, by whom and
// at what level (ADR 0041).

import { randomUUID } from 'node:crypto';

import { parseDefinition } from '@pixel-scientists/domain/forms';
import { addDays, instantAt, todayIn } from '@pixel-scientists/domain/platform';
import { defineWorkflow, workflowDefinitionSchema } from '@pixel-scientists/domain/workflow';

import { familyNames, givenNames } from '../../names.ts';
import { addPerson, personEmail, type PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const ZONE = 'Europe/London';

/** The approval of an expense claim, as modules/volunteers/src/contracts/workflow.ts ships it. */
export const shippedExpenseClaimWorkflow = workflowDefinitionSchema.parse(
  defineWorkflow({
    key: 'volunteers.expense_claim',
    version: 1,
    sensitiveRead: false,
    states: [
      { id: 'asked', label: 'Waiting for approval' },
      { id: 'approved', label: 'Approved', terminal: true },
    ],
    initial: 'asked',
    transitions: [
      {
        from: 'asked',
        to: 'approved',
        label: 'Approve claim',
        permission: 'volunteers.expenses.approve',
        approval: 'approve_claim',
      },
    ],
    approvalSteps: [
      {
        id: 'approve_claim',
        label: 'Approve a volunteer’s expense claim',
        approveLabel: 'Approve claim',
        rejectLabel: 'Refuse claim',
        permission: 'volunteers.expenses.approve',
        approvers: 1,
        minApprovers: 1,
        movesMoney: true,
      },
    ],
  }),
);

export const STAGES = [
  ['applied', 'Applied', 'applying', 'none', 'We have your application and will be in touch.'],
  [
    'chat',
    'Getting to know you',
    'applying',
    'none',
    'We are arranging a chat with you about the role.',
  ],
  [
    'checks',
    'References and checks',
    'applying',
    'none',
    'We are taking up references and any checks the role needs.',
  ],
  ['active', 'Active', 'active', 'warn', 'You are volunteering.'],
  ['paused', 'Taking a break', 'paused', 'none', 'You are taking a break from this role.'],
  ['finished', 'Finished', 'ended', 'none', 'This has finished.'],
  ['declined', 'Not taken on', 'ended', 'none', 'We have not taken this further.'],
] as const;

export type StageKey = (typeof STAGES)[number][0];

export const REQUIREMENTS = [
  {
    key: 'reference',
    name: 'Reference',
    kind: 'reference',
    guidance: 'From someone who has known you for at least two years and is not family.',
    levels: [],
    quantity: 2,
    months: null,
  },
  {
    key: 'check',
    name: 'Criminal record check',
    kind: 'check',
    guidance:
      'We need to see the certificate itself. We write down its level and date, and never keep a copy.',
    levels: ['Basic', 'Standard', 'Enhanced', 'Enhanced with barred lists'],
    quantity: 1,
    months: 36,
  },
  {
    key: 'training',
    name: 'Safeguarding training',
    kind: 'training',
    guidance: 'Two hours online. Ask us for the link.',
    levels: [],
    quantity: 1,
    months: 24,
  },
  {
    key: 'agreement',
    name: 'Volunteer agreement',
    kind: 'agreement',
    guidance: 'What you can expect from us, and what we ask of you.',
    levels: [],
    quantity: 1,
    months: null,
  },
] as const;

export type RequirementKey = (typeof REQUIREMENTS)[number]['key'];

export const LISTS = [
  ['expense_kind', 'Mileage', 'mile', 45],
  ['expense_kind', 'Public transport', '', null],
  ['expense_kind', 'Parking', '', null],
  ['expense_kind', 'Meals', '', null],
  ['expense_kind', 'Materials', '', null],
  ['leaving_reason', 'Moved away', '', null],
  ['leaving_reason', 'Work or study', '', null],
  ['leaving_reason', 'Health or caring', '', null],
  ['leaving_reason', 'The role ended', '', null],
  ['leaving_reason', 'Another reason', '', null],
  ['thanks_kind', 'Message', '', null],
  ['thanks_kind', 'Card or letter', '', null],
  ['thanks_kind', 'Long service', '', null],
] as const;

interface RoleRow {
  readonly title: string;
  readonly summary: string;
  readonly description: string;
  readonly place: string;
  readonly commitment: string;
  readonly status: 'draft' | 'open' | 'closed';
  readonly places: number | null;
  /** Days from seeding, or null for a role with no last day. */
  readonly closes: number | null;
  readonly needs: readonly RequirementKey[];
}

const ROLES = {
  buddy: {
    title: 'Digital buddy',
    summary: 'Sit beside someone who is new to being online, and go at their pace.',
    description:
      'Our drop-ins are for people who have never felt at home with a phone, a tablet or a computer. As a buddy you sit with one or two people and help with whatever they came for: a video call to family, a doctor’s appointment, a form they have been putting off.\n\nYou do not need to be good with computers. You need to be patient, and happy to explain the same thing a third time.\n\nWe give you safeguarding training and pair you with someone experienced for your first three sessions. We pay your travel.',
    place: 'Kettlewick Library and Ropewalk Yard, Hollinsea',
    commitment: 'Two hours a week, for at least three months',
    status: 'open',
    places: 24,
    closes: null,
    needs: ['reference', 'check', 'training', 'agreement'],
  },
  steward: {
    title: 'Event steward',
    summary: 'Welcome people to our community days and help the day run well.',
    description:
      'Once a month we take over a hall somewhere on the coast for a community day, with stalls from the groups we fund. Stewards greet people, show them round, put chairs out and put them back.\n\nCome to one or come to them all.',
    place: 'Halls across Hollinsea and the villages',
    commitment: 'One Saturday a month, as often as suits you',
    status: 'open',
    places: null,
    closes: null,
    needs: ['agreement'],
  },
  office: {
    title: 'Office helper',
    summary: 'Help our small team keep on top of the post, the phones and the filing.',
    description:
      'Monday mornings are our busiest. You would answer the phone, open the post and help applicants who call in find the right person.',
    place: 'Hollinsea Community Foundation, Harbour Street',
    commitment: 'Three hours on a Monday morning',
    status: 'open',
    places: 14,
    closes: 24,
    needs: ['reference', 'agreement'],
  },
  stories: {
    title: 'Story collector',
    summary: 'Visit the groups we fund and write down what changed.',
    description: 'You would visit two or three groups and write a page about each.',
    place: 'Across our area',
    commitment: 'About ten days over one summer',
    status: 'closed',
    places: 5,
    closes: null,
    needs: ['training', 'agreement'],
  },
  driver: {
    title: 'Minibus driver',
    summary: '',
    description: '',
    place: '',
    commitment: '',
    status: 'draft',
    places: null,
    closes: null,
    needs: ['check', 'agreement'],
  },
} as const satisfies Readonly<Record<string, RoleRow>>;

type RoleKey = keyof typeof ROLES;

/** Someone's time in one role. Every day is counted from seeding, and is negative in the past. */
interface Stay {
  readonly role: RoleKey;
  readonly stage: StageKey;
  readonly applied: number;
  readonly started?: number;
  readonly ended?: number;
  readonly message?: string;
  /** Answers to the digital buddy form. */
  readonly answers?: Readonly<Record<string, unknown>>;
}

interface Person {
  readonly name: readonly [string, string];
  /** An account that already exists, found by its address, in place of a new person. */
  readonly email?: string;
  readonly stays: readonly Stay[];
  readonly left?: readonly [day: number, reason: string];
  readonly note?: string;
  readonly thanks?: readonly (readonly [day: number, kind: string, message: string])[];
}

/** Someone whose rows are filled in by the pattern everyone follows. */
const nameAt = (index: number): readonly [string, string] => [
  givenNames[(index * 7 + 3) % givenNames.length] ?? 'Sam',
  familyNames[(index * 11 + 5) % familyNames.length] ?? 'Marsh',
];

const active = (role: RoleKey, started: number, before = 24): Stay => ({
  role,
  stage: 'active',
  applied: started - before,
  started,
});

/** The people whose place in the demo is written by hand; the rest follow from `nameAt`. */
export const namedVolunteers: readonly Person[] = [
  {
    name: ['Jordan', 'Heslop'],
    email: 'jordan.heslop@applicants.hollinsea.example',
    stays: [active('buddy', -212), active('steward', -120)],
    note: 'Also runs a charity we fund. Prefers the evening sessions.',
    thanks: [
      [
        -46,
        'Message',
        'Jordan, three people told us this month that you are the reason they came back a second time. Thank you for the way you explain things.',
      ],
    ],
  },
  {
    name: ['Wilf', 'Garbutt'],
    stays: [active('buddy', -790), active('office', -610)],
    thanks: [
      [-60, 'Long service', 'Two years of Tuesdays, Wilf. We are very lucky to have you.'],
      [-400, 'Card or letter', 'A card from everyone at the Kettlewick drop-in.'],
    ],
  },
  {
    name: ['Noreen', 'Sayer'],
    stays: [active('steward', -640), active('office', -300)],
    thanks: [[-90, 'Card or letter', 'For running the front desk through the whole autumn round.']],
  },
  {
    name: ['Tobias', 'Fenn'],
    stays: [
      {
        role: 'buddy',
        stage: 'applied',
        applied: -2,
        answers: {
          f_why: 'My gran learned to video call at one of your drop-ins and it changed her week.',
          f_when: ['tuesday'],
          f_helped: false,
        },
      },
    ],
  },
  {
    name: ['Priti', 'Vaswani'],
    stays: [
      {
        role: 'buddy',
        stage: 'applied',
        applied: -6,
        answers: {
          f_why: 'I retired from the council in the summer and I would like to be useful again.',
          f_when: ['tuesday', 'thursday'],
          f_helped: true,
          f_where: 'I trained new staff on our booking system for eleven years.',
        },
      },
    ],
  },
  {
    name: ['Lachlan', 'Orde'],
    stays: [
      {
        role: 'buddy',
        stage: 'chat',
        applied: -15,
        answers: {
          f_why: 'I am at college and want experience of working with older people.',
          f_when: ['thursday'],
          f_helped: false,
        },
      },
    ],
  },
  {
    name: ['Marguerite', 'Stobbart'],
    stays: [
      {
        role: 'buddy',
        stage: 'checks',
        applied: -31,
        answers: {
          f_why: 'I used to teach adult literacy and I miss it.',
          f_when: ['tuesday'],
          f_helped: true,
          f_where: 'Hollinsea College, for nineteen years.',
        },
      },
    ],
  },
  {
    name: ['Idris', 'Kellaway'],
    stays: [
      {
        role: 'office',
        stage: 'applied',
        applied: -1,
        message:
          'I am free on Mondays until the summer and have worked on a reception desk before.',
      },
    ],
  },
  {
    name: ['Cass', 'Pringle'],
    stays: [
      {
        role: 'steward',
        stage: 'chat',
        applied: -9,
        message: 'I came to the Coldwell day and thought: I could do that.',
      },
    ],
  },
  {
    name: ['Rory', 'Thackray'],
    stays: [{ role: 'buddy', stage: 'declined', applied: -140, ended: -122 }],
  },
  {
    name: ['Odette', 'Marlowe'],
    stays: [{ role: 'buddy', stage: 'paused', applied: -420, started: -395 }],
    note: 'Back after Easter, once her daughter’s baby has arrived.',
  },
];

/** Which roles the rest take up, in turn. */
const PATTERN: readonly RoleKey[] = ['buddy', 'steward', 'buddy', 'steward', 'office'];

/** How many people the pattern below adds. */
const REST = 38;

function rest(): Person[] {
  return Array.from({ length: REST }, (_, index): Person => {
    const name = nameAt(index);
    // They joined over two years and a half, a few each month.
    const started = -30 - ((index * 53) % 860);
    const role = PATTERN[index % PATTERN.length] ?? 'buddy';
    if (index % 6 === 4 && started < -200) {
      const ended = Math.round(started / (index % 4 === 0 ? 3 : 2.2));
      const reasons = ['Moved away', 'Work or study', 'Health or caring', 'Another reason'];
      return {
        name,
        stays: [{ role, stage: 'finished', applied: started - 20, started, ended }],
        left: [ended, reasons[index % reasons.length] ?? 'Another reason'],
      };
    }
    if (index % 9 === 7 && started < -500) {
      return {
        name,
        stays: [
          { role: 'stories', stage: 'finished', applied: -510, started: -490, ended: -400 },
          active(role, Math.max(started, -380)),
        ],
      };
    }
    return {
      name,
      stays:
        index % 8 === 2 && role !== 'office'
          ? [active(role, started), active('office', -90)]
          : [active(role, started)],
    };
  });
}

/** One pattern of shifts: which day of the week, when, where and how many. */
interface Rota {
  readonly role: RoleKey;
  /** 0 is Sunday. */
  readonly weekday: number;
  readonly from: string;
  readonly to: string;
  readonly place: string;
  readonly places: number;
  /** Weeks before and after seeding. */
  readonly weeks: readonly [number, number];
  /** Only the first of its weekday in a month. */
  readonly monthly?: boolean;
  readonly note?: string;
}

const ROTAS: readonly Rota[] = [
  {
    role: 'buddy',
    weekday: 2,
    from: '14:00',
    to: '16:00',
    place: 'Kettlewick Library, reading room',
    places: 4,
    weeks: [-56, 8],
  },
  {
    role: 'buddy',
    weekday: 4,
    from: '18:00',
    to: '20:00',
    place: 'Ropewalk Yard, Hollinsea',
    places: 3,
    weeks: [-40, 8],
    note: 'Ring the side bell. The front is locked after six.',
  },
  {
    role: 'office',
    weekday: 1,
    from: '10:00',
    to: '13:00',
    place: 'Harbour Street',
    places: 2,
    weeks: [-30, 6],
  },
  {
    role: 'steward',
    weekday: 6,
    from: '10:00',
    to: '15:00',
    place: 'Community day',
    places: 8,
    weeks: [-56, 14],
    monthly: true,
    note: 'Lunch is on us. Wear something warm.',
  },
];

const HALLS = [
  'Coldwell Staithes, Miners’ Hall',
  'Brantmoor Community Centre',
  'Hollinsea Town Hall',
  'Kettlewick Village Hall',
] as const;

export const buddyForm = {
  sections: [
    {
      id: 's_you',
      title: 'About you and the role',
      fields: [
        {
          id: 'f_why',
          type: 'long_text',
          label: 'Why would you like to be a digital buddy?',
          hint: 'A few sentences is plenty.',
          required: true,
          classification: 'personal',
          maxCharacters: 1500,
        },
        {
          id: 'f_when',
          type: 'multiple_choice',
          label: 'Which sessions could you come to?',
          required: true,
          classification: 'internal',
          options: [
            { value: 'tuesday', label: 'Tuesday afternoons at Kettlewick Library' },
            { value: 'thursday', label: 'Thursday evenings at Ropewalk Yard' },
          ],
        },
        {
          id: 'f_helped',
          type: 'yes_no',
          label: 'Have you helped people learn something before?',
          hint: 'It is fine if you have not.',
          required: true,
          classification: 'internal',
        },
        {
          id: 'f_where',
          type: 'long_text',
          label: 'Tell us a little about it',
          required: false,
          classification: 'personal',
          maxCharacters: 1000,
          conditions: [{ field: 'f_helped', equals: true }],
        },
      ],
    },
  ],
};

interface ClaimRow {
  /** Which active volunteer, counted from the longest serving. */
  readonly who: number;
  readonly status: 'claimed' | 'returned' | 'asked' | 'approved' | 'refused' | 'paid';
  readonly made: number;
  readonly lines: readonly (readonly [kind: string, detail: string, amount: number])[];
  readonly note?: string;
  readonly returned?: string;
}

/** The mileage rate the lists above give, in pence. */
const MILE = 45;

const CLAIMS: readonly ClaimRow[] = [
  {
    who: 2,
    status: 'claimed',
    made: -1,
    lines: [['Mileage', 'Brantmoor to Kettlewick and back', 24]],
  },
  {
    who: 5,
    status: 'claimed',
    made: -4,
    lines: [
      ['Public transport', 'Return bus, two sessions', 1_160],
      ['Materials', 'Large-print handouts', 640],
    ],
  },
  {
    who: 0,
    status: 'returned',
    made: -11,
    lines: [['Parking', 'Harbour Street', 820]],
    returned:
      'Could you add which day this was for? The ticket says the 3rd but you gave the 10th.',
  },
  {
    who: 7,
    status: 'asked',
    made: -8,
    lines: [
      ['Mileage', 'Four sessions at Ropewalk Yard', 88],
      ['Parking', 'Ropewalk Yard, four evenings', 1_200],
    ],
  },
  { who: 3, status: 'asked', made: -6, lines: [['Meals', 'Community day, no lunch laid on', 895]] },
  { who: 1, status: 'approved', made: -16, lines: [['Mileage', 'Community day at Coldwell', 38]] },
  {
    who: 9,
    status: 'refused',
    made: -70,
    lines: [['Materials', 'New printer cartridge', 4_200]],
    note: 'I ran out at home.',
  },
];

/** A paid claim most months, so the figures have a year behind them. */
const PAID = Array.from({ length: 16 }, (_, index): ClaimRow => ({
  who: (index * 5) % 13,
  status: 'paid',
  made: -28 - index * 21,
  lines:
    index % 3 === 0
      ? [['Public transport', 'Return bus, a month of sessions', 1_800 + (index % 4) * 310]]
      : [['Mileage', 'A month of sessions', 46 + ((index * 17) % 60)]],
}));

export const at = (day: string, time: string): Date => {
  const instant = instantAt(ZONE, `${day}T${time}`);
  if (instant === null) throw new Error(`${day} ${time} is not a time in ${ZONE}.`);
  return instant;
};

export const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

/** Midday on a day, for a row someone made that day, and never later than now. */
export const noon = (day: string) => new Date(Math.min(at(day, '12:00').getTime(), Date.now()));

/** The day something seen on `day` for `months` is good until. */
export function until(day: string, months: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
}

export async function writeVolunteers(writer: PartWriter): Promise<void> {
  const { client, insert, tenant, tenantId } = writer;
  const today = todayIn(ZONE);
  const day = (offset: number) => addDays(today, offset);
  const admin = writer.member('tenant_admin');
  const lead = writer.member('programme_manager');
  const made = (offset: number, by = lead) => ({
    created_at: noon(day(offset)),
    created_by: by,
    updated_at: noon(day(offset)),
    updated_by: by,
  });
  const once = (offset: number, by = lead) => ({
    created_at: noon(day(offset)),
    created_by: by,
  });

  // The programme manager looks after volunteers too, as happens in a small team.
  await client.query(
    'UPDATE app.membership SET roles = array_append(roles, $2) WHERE id = $1 AND NOT $2 = ANY (roles)',
    [lead, 'volunteer_coordinator'],
  );

  const stamped = [
    'setting',
    'stage',
    'requirement',
    'list_item',
    'role',
    'volunteer',
    'involvement',
    'evidence',
    'thanks',
    'shift',
    'booking',
    'hours',
    'expense_claim',
  ];
  await backdated(
    client,
    [
      ...stamped.flatMap((table) => [
        [`volunteers.${table}`, 'set_created_at'] as const,
        [`volunteers.${table}`, 'set_updated_at'] as const,
      ]),
      ['volunteers.role_requirement', 'set_created_at'],
      ['volunteers.stage_move', 'set_created_at'],
      ['volunteers.expense_item', 'set_created_at'],
      ['volunteers.expense_item', 'check_item_change'],
      ['forms.response', 'keep_response'],
      ['app.workflow_definition', 'set_created_at'],
      ['app.workflow_definition', 'check_workflow_definition'],
      ['app.workflow_definition_version', 'set_created_at'],
      ['app.workflow_definition_version', 'check_workflow_definition_version'],
      ['app.approval_request', 'check_approval_request'],
      ['app.approval_decision', 'check_approval_decision'],
    ],
    async () => {
      const began = -900;
      await insert('volunteers.setting', {
        tenant_id: tenantId,
        intro:
          'Volunteers run our drop-ins, our community days and half our office. Whatever time you have, there is probably something here for it.',
        ...made(began, admin),
      });
      const stages = new Map<StageKey, string>();
      for (const [position, [key, name, kind, gate, words]] of STAGES.entries()) {
        const id = await insert('volunteers.stage', {
          tenant_id: tenantId,
          name,
          kind,
          gate,
          portal_words: words,
          position,
          ...made(began, admin),
        });
        stages.set(key, id);
      }
      const requirements = new Map<RequirementKey, string>();
      for (const [position, need] of REQUIREMENTS.entries()) {
        const id = await insert('volunteers.requirement', {
          tenant_id: tenantId,
          name: need.name,
          kind: need.kind,
          guidance: need.guidance,
          levels: need.levels,
          quantity: need.quantity,
          valid_months: need.months,
          position,
          ...made(began, admin),
        });
        requirements.set(need.key, id);
      }
      const items = new Map<string, string>();
      for (const [position, [list, name, unit, rate]] of LISTS.entries()) {
        const id = await insert('volunteers.list_item', {
          tenant_id: tenantId,
          list,
          name,
          unit,
          rate_minor: rate,
          currency: rate === null ? null : 'GBP',
          position,
          ...made(began, admin),
        });
        items.set(name, id);
      }
      const known = <K>(ids: ReadonlyMap<K, string>, key: K): string => {
        const id = ids.get(key);
        if (id === undefined) throw new Error(`The demo's volunteering has no ${String(key)}.`);
        return id;
      };

      const formId = await insert('forms.form', {
        tenant_id: tenantId,
        kind: 'interest',
        title: 'Become a digital buddy',
        description: 'Three or four questions. It takes about five minutes.',
        respondents: 'signed_in',
        opens_at: noon(day(-380)),
        retention_months: 24,
        confirmation_message: 'Thank you. We read every answer and reply within a week.',
        ...made(-380),
      });
      const parsed = parseDefinition(buddyForm);
      if (!parsed.success) throw new Error('The demo’s digital buddy form is not a valid form.');
      const configId = await insert('app.config_version', {
        tenant_id: tenantId,
        entity_type: 'forms.form',
        entity_id: formId,
        version: 1,
        author_id: lead,
        diff: '{}',
      });
      const formVersionId = await insert('forms.form_version', {
        tenant_id: tenantId,
        form_id: formId,
        version: 1,
        status: 'published',
        definition: JSON.stringify(parsed.data),
        published_by: lead,
        config_version_id: configId,
        created_by: lead,
        updated_by: lead,
      });

      const roles = new Map<RoleKey, string>();
      for (const [key, role] of Object.entries(ROLES) as [RoleKey, RoleRow][]) {
        const id = await insert('volunteers.role', {
          tenant_id: tenantId,
          title: role.title,
          summary: role.summary,
          description: role.description,
          place: role.place,
          commitment: role.commitment,
          status: role.status,
          places: role.places,
          closes_on: role.closes === null ? null : day(role.closes),
          application_form_id: key === 'buddy' ? formId : null,
          lead_id: role.status === 'draft' ? null : lead,
          opened_at: role.status === 'draft' ? null : noon(day(began + 5)),
          ...made(role.status === 'draft' ? -5 : began + 5),
        });
        roles.set(key, id);
        for (const need of role.needs) {
          await insert('volunteers.role_requirement', {
            tenant_id: tenantId,
            role_id: id,
            requirement_id: known(requirements, need),
            ...once(began + 5),
          });
        }
      }

      const people = [...namedVolunteers, ...rest()];
      const volunteers: { id: string; person: Person; since: number }[] = [];
      for (const [index, person] of people.entries()) {
        const { rows } = await client.query<{ id: string }>(
          'SELECT id FROM party.person WHERE tenant_id = $1 AND email = $2',
          [tenantId, person.email ?? ''],
        );
        const personId =
          rows[0]?.id ??
          (await addPerson(writer, person.name, personEmail(tenant, 'volunteers', person.name)));
        const since = Math.min(...person.stays.map(({ applied }) => applied));
        const id = await insert('volunteers.volunteer', {
          tenant_id: tenantId,
          person_id: personId,
          since_on: day(since),
          left_on: person.left === undefined ? null : day(person.left[0]),
          leaving_reason_id: person.left === undefined ? null : known(items, person.left[1]),
          note: person.note ?? '',
          ...made(since),
        });
        volunteers.push({ id, person, since });

        for (const stay of person.stays) {
          const responseId =
            stay.answers === undefined
              ? null
              : await insert('forms.response', {
                  tenant_id: tenantId,
                  form_id: formId,
                  form_version_id: formVersionId,
                  route: 'signed_in',
                  respondent_person_id: personId,
                  status: 'submitted',
                  answers: JSON.stringify(stay.answers),
                  submitted_at: noon(day(stay.applied)),
                  retain_until: new Date(noon(day(stay.applied)).getTime() + 730 * DAY),
                  created_at: noon(day(stay.applied)),
                  created_by: lead,
                  updated_at: noon(day(stay.applied)),
                  updated_by: lead,
                });
          const involvementId = await insert('volunteers.involvement', {
            tenant_id: tenantId,
            volunteer_id: id,
            role_id: known(roles, stay.role),
            stage_id: known(stages, stay.stage),
            source: stay.answers !== undefined || index % 3 !== 0 ? 'portal' : 'staff',
            response_id: responseId,
            message: stay.message ?? '',
            started_on: stay.started === undefined ? null : day(stay.started),
            ended_on: stay.ended === undefined ? null : day(stay.ended),
            ...made(stay.applied),
          });
          // The way everyone gets where they are: one stage at a time.
          const way: (readonly [StageKey, number])[] = [['applied', stay.applied]];
          const step = (stage: StageKey, on: number) => way.push([stage, on]);
          if (stay.stage !== 'applied') step('chat', stay.applied + 4);
          if (stay.stage === 'checks' || stay.started !== undefined)
            step('checks', stay.applied + 9);
          if (stay.started !== undefined) step('active', stay.started);
          if (stay.stage === 'paused') step('paused', -48);
          if (stay.ended !== undefined) step(stay.stage, stay.ended);
          for (const [place, [stage, on]] of way.entries()) {
            const from = way[place - 1];
            await insert('volunteers.stage_move', {
              tenant_id: tenantId,
              involvement_id: involvementId,
              from_stage_id: from === undefined ? null : known(stages, from[0]),
              to_stage_id: known(stages, stage),
              note:
                stay.stage === 'declined' && stage === 'declined'
                  ? 'Wanted paid work. Pointed them to the college’s jobs board.'
                  : '',
              ...once(Math.min(on, 0)),
            });
          }
        }

        await writeSeen({ id, person, index });
      }

      /** What was seen for one volunteer: everything their roles ask for, and a few things missing or lapsing. */
      async function writeSeen({
        id,
        person,
        index,
      }: {
        id: string;
        person: Person;
        index: number;
      }) {
        const needs = new Map<RequirementKey, number>();
        for (const stay of person.stays) {
          if (stay.stage === 'applied' || stay.stage === 'chat' || stay.stage === 'declined')
            continue;
          for (const need of ROLES[stay.role].needs) {
            needs.set(need, Math.min(needs.get(need) ?? 0, stay.started ?? 0));
          }
        }
        for (const need of REQUIREMENTS) {
          const started = needs.get(need.key);
          if (started === undefined) continue;
          const waiting = person.stays.every(({ stage }) => stage === 'checks');
          const count = need.quantity;
          for (let copy = 0; copy < count; copy += 1) {
            // Someone at the checks stage has one reference in and the rest asked for.
            const asked = waiting && !(need.key === 'reference' && copy === 0);
            let seen = waiting ? -8 : started - 3 - copy;
            // Whatever lapses is done again in time, but for a few people.
            if (need.months !== null && !asked) {
              const length = Math.round(need.months * 30.44);
              while (seen + length < -20) seen += length - 25;
              if (need.key === 'training' && index % 11 === 6) seen = -length - 12;
              if (need.key === 'training' && index % 11 === 9) seen = -length + 17;
              if (need.key === 'check' && index % 13 === 8) seen = -length + 26;
            }
            await insert('volunteers.evidence', {
              tenant_id: tenantId,
              volunteer_id: id,
              requirement_id: known(requirements, need.key),
              status: asked ? 'asked' : 'seen',
              level: need.key === 'check' && !asked ? 'Enhanced' : '',
              detail: '',
              seen_on: asked ? null : day(seen),
              seen_by: asked ? null : lead,
              expires_on: asked || need.months === null ? null : until(day(seen), need.months),
              ...made(asked ? -7 : seen),
            });
          }
        }
        for (const [on, kind, message] of person.thanks ?? []) {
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

      /** Who was active in a role on a day, longest serving first. */
      const activeOn = (role: RoleKey, offset: number) =>
        volunteers.filter(({ person }) =>
          person.stays.some(
            (stay) =>
              stay.role === role &&
              stay.started !== undefined &&
              stay.started <= offset &&
              (stay.ended ?? 1_000) > offset &&
              (stay.stage !== 'paused' || offset < -48),
          ),
        );

      for (const [pattern, rota] of ROTAS.entries()) {
        const seriesId = randomUUID();
        const role = known(roles, rota.role);
        for (let week = rota.weeks[0]; week <= rota.weeks[1]; week += 1) {
          const offset = week * 7 + ((rota.weekday - weekdayOf(today) + 7) % 7);
          const on = day(offset);
          if (rota.monthly === true && Number(on.slice(8)) > 7) continue;
          const starts = at(on, rota.from);
          const ends = at(on, rota.to);
          const over = ends.getTime() < Date.now();
          // A few weeks off: the last week of December and the first of January.
          const holiday = on.slice(5) >= '12-24' || on.slice(5) <= '01-02';
          const planned = offset < 0 ? offset - 28 : -10;
          const shiftId = await insert('volunteers.shift', {
            tenant_id: tenantId,
            role_id: role,
            series_id: seriesId,
            starts_at: starts,
            ends_at: ends,
            place:
              rota.monthly === true
                ? (HALLS[Number(on.slice(5, 7)) % HALLS.length] ?? rota.place)
                : rota.place,
            note: rota.note ?? '',
            places: rota.places,
            status: holiday ? 'cancelled' : 'planned',
            ...made(planned),
          });
          if (holiday) continue;
          const who = activeOn(rota.role, Math.min(offset, 0));
          // Full most weeks, short in some, and thinner the further ahead it is.
          const short = (week * 7 + pattern * 3 + 700) % 5 === 0 ? 1 : 0;
          const ahead = offset > 21 ? 2 : offset > 7 ? 1 : 0;
          const wanted = Math.max(0, Math.min(rota.places - short - ahead, who.length));
          const first = Math.abs(week) * rota.places;
          for (let place = 0; place < wanted; place += 1) {
            const volunteer = who[(first + place) % who.length];
            if (volunteer === undefined) continue;
            // Who came to the latest shifts has still to be written down.
            const recorded = over && offset < -6;
            const missed = recorded && (first + place) % 14 === 9;
            const bookingId = await insert('volunteers.booking', {
              tenant_id: tenantId,
              shift_id: shiftId,
              volunteer_id: volunteer.id,
              status: missed ? 'missed' : recorded ? 'attended' : 'booked',
              source: place % 3 === 2 ? 'staff' : 'portal',
              ...made(Math.min(offset, 0) - 5 - place),
            });
            if (!recorded || missed) continue;
            const settled = new Date(Math.min(ends.getTime() + 20 * HOUR, Date.now()));
            await insert('volunteers.hours', {
              tenant_id: tenantId,
              volunteer_id: volunteer.id,
              role_id: role,
              booking_id: bookingId,
              worked_on: on,
              minutes: (ends.getTime() - starts.getTime()) / 60_000,
              status: 'confirmed',
              decided_at: settled,
              decided_by: lead,
              created_at: settled,
              created_by: lead,
              updated_at: settled,
              updated_by: lead,
            });
          }
        }
      }

      // Hours people logged for themselves: some to confirm, and one sent back.
      const helpers = activeOn('buddy', 0);
      const extra: readonly (readonly [number, number, number, string, string])[] = [
        [0, -3, 45, 'Took a laptop round to someone who could not get to the session.', ''],
        [1, -5, 90, 'Wrote the handout on spotting scam texts.', ''],
        [3, -8, 60, 'Set up the tablets before the session.', ''],
        [4, -2, 120, 'Covered for someone at Kettlewick.', ''],
        [0, -13, 600, 'Session and set-up.', 'Ten hours looks like a slip. Was it one hour?'],
      ];
      for (const [who, on, minutes, note, back] of extra) {
        const volunteer = helpers[who % helpers.length];
        if (volunteer === undefined) continue;
        await insert('volunteers.hours', {
          tenant_id: tenantId,
          volunteer_id: volunteer.id,
          role_id: known(roles, 'buddy'),
          worked_on: day(on),
          minutes,
          note,
          status: back === '' ? 'logged' : 'returned',
          return_note: back,
          decided_at: back === '' ? null : noon(day(on + 2)),
          decided_by: back === '' ? null : lead,
          ...made(on),
        });
      }

      await writeClaims();
      // A refusal is checked at the end of the transaction, which would stop the
      // triggers being put back: check it now.
      await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      await client.query('SET CONSTRAINTS ALL DEFERRED');

      async function writeClaims() {
        const stored = made(-400, admin);
        const definitionId = await insert('app.workflow_definition', {
          tenant_id: tenantId,
          key: shippedExpenseClaimWorkflow.key,
          created_by: admin,
          created_at: stored.created_at,
        });
        const versionId = await insert('app.workflow_definition_version', {
          tenant_id: tenantId,
          definition_id: definitionId,
          version: 1,
          document: JSON.stringify(shippedExpenseClaimWorkflow),
          created_by: admin,
          created_at: stored.created_at,
        });
        const claimants = [...activeOn('buddy', 0), ...activeOn('steward', 0)];
        for (const claim of [...CLAIMS, ...PAID]) {
          const volunteer = claimants[claim.who % claimants.length];
          if (volunteer === undefined) continue;
          const lines = claim.lines.map(([kind, detail, amount]) => ({
            kind,
            detail,
            quantity: kind === 'Mileage' ? amount : null,
            amount: kind === 'Mileage' ? amount * MILE : amount,
          }));
          const total = lines.reduce((sum, line) => sum + line.amount, 0);
          const checked = noon(day(Math.min(claim.made + 2, 0)));
          const decided = noon(day(Math.min(claim.made + 4, 0)));
          const settled = claim.status !== 'asked';
          const asked = !['claimed', 'returned'].includes(claim.status);
          const requestId = asked
            ? await insert('app.approval_request', {
                tenant_id: tenantId,
                definition_version_id: versionId,
                definition_key: shippedExpenseClaimWorkflow.key,
                step_id: 'approve_claim',
                required_approvals: 1,
                status: !settled ? 'pending' : claim.status === 'refused' ? 'rejected' : 'approved',
                requested_by: lead,
                requested_at: checked,
                closed_by: settled ? admin : null,
                closed_at: settled ? decided : null,
                updated_at: settled ? decided : checked,
                retain_until: settled ? new Date(decided.getTime() + 2_555 * DAY) : null,
              })
            : null;
          if (requestId !== null && settled) {
            await insert('app.approval_decision', {
              tenant_id: tenantId,
              request_id: requestId,
              decided_by: admin,
              outcome: claim.status === 'refused' ? 'reject' : 'approve',
              reason_code: claim.status === 'refused' ? 'outside_policy' : null,
              decided_at: decided,
              retain_until: new Date(decided.getTime() + 2_555 * DAY),
            });
          }
          const claimId = await insert('volunteers.expense_claim', {
            tenant_id: tenantId,
            volunteer_id: volunteer.id,
            status: claim.status,
            currency: 'GBP',
            total_minor: total,
            note: claim.note ?? '',
            return_note: claim.returned ?? '',
            approval_request_id: requestId,
            paid_on: claim.status === 'paid' ? day(claim.made + 9) : null,
            paid_by: claim.status === 'paid' ? lead : null,
            paid_reference: claim.status === 'paid' ? `VOL ${day(claim.made + 9).slice(0, 7)}` : '',
            ...made(claim.made),
          });
          for (const [position, line] of lines.entries()) {
            await insert('volunteers.expense_item', {
              tenant_id: tenantId,
              claim_id: claimId,
              kind_id: known(items, line.kind),
              position,
              spent_on: day(claim.made - 1 - position),
              detail: line.detail,
              quantity: line.quantity,
              amount_minor: line.amount,
              receipt_seen: asked && line.quantity === null,
              ...once(claim.made),
            });
          }
        }
      }
    },
  );
}
