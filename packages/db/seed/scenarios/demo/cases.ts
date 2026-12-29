// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's Case Management (ADR 0081): two services it runs itself.
// One-to-one support is restricted to the people on each case, and takes
// referrals from a form on its website. Digital coaching is open to everyone
// who works on cases, and emails reminders of appointments to those who
// agreed. Fifteen months of referrals give the figures something
// to show, and a few cases are written in full: one just begun, one well on,
// one restricted with a serious concern, one waiting too long, one late.
//
// Every date is counted from the day the seed runs. Every person, answer and
// note is invented, and each phone number is one Ofcom keeps for drama. No
// document is seeded, since the seed stores no file.

import { createHash } from 'node:crypto';

import { parseDefinition } from '@pixel-scientists/domain/forms';

import { familyNames, givenNames } from '../../names.ts';
import { dramaPhone } from '../../synthetic.ts';
import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;
const at = (days: number, hour: number, minute = 0) => {
  const moment = new Date(Date.now() + days * DAY);
  moment.setUTCHours(hour, minute, 0, 0);
  return moment;
};
/** The day before a weekend for a day in one, when nobody is at work. */
const workday = (days: number) => {
  const weekday = at(days, 12).getUTCDay();
  return days - (weekday === 6 ? 1 : weekday === 0 ? 2 : 0);
};
const dateFromNow = (days: number) => at(days, 12).toISOString().slice(0, 10);
const digest = (text: string) => createHash('sha256').update(text).digest();

/** The case team: who manages it, who works on cases, and who looks after safeguarding. */
export const caseStaff = [
  ['Nadia', 'Forster', 'case_manager'],
  ['Owen', 'Charlton', 'case_worker'],
  ['Ellie', 'Raine', 'case_worker'],
  ['Ruth', 'Dixon', 'safeguarding_lead'],
] as const;

type Worker = 'owen' | 'ellie' | 'nadia';

const options = (pairs: readonly (readonly [string, string])[]) =>
  pairs.map(([value, label]) => ({ value, label }));

const referralForm = {
  sections: [
    {
      id: 's_who',
      title: 'Who needs some help?',
      fields: [
        {
          id: 'f_intro',
          type: 'content',
          body: 'Ask for yourself, or for someone who has said you may. We ring within five working days.',
        },
        ...(
          [
            ['f_given', 'short_text', 'First name', true],
            ['f_family', 'short_text', 'Last name', true],
            ['f_email', 'email', 'Email address', false],
            ['f_phone', 'phone', 'Phone number', true],
          ] as const
        ).map(([id, type, label, required]) => ({
          id,
          type,
          label,
          required,
          identity: true,
          classification: 'personal',
        })),
      ],
    },
    {
      id: 's_what',
      title: 'What would help?',
      fields: [
        {
          id: 'f_reason',
          type: 'long_text',
          label: 'What is going on, and what would you like to change?',
          required: true,
          classification: 'personal',
          maxWords: 300,
        },
        {
          id: 'f_referrer',
          type: 'short_text',
          label: 'If you are asking for someone else, your name and organisation',
          identity: true,
          classification: 'personal',
        },
      ],
    },
  ],
};

const formReferrals = [
  {
    days: -1,
    answers: {
      f_given: 'Pauline',
      f_family: 'Storey',
      f_phone: dramaPhone(41),
      f_reason:
        'My bank branch has shut and they want me to do it all on a phone. I do not know where to start and I do not want to ask my son again.',
    },
  },
  {
    days: -3,
    answers: {
      f_given: 'Tomasz',
      f_family: 'Wilk',
      f_email: 'tomasz.wilk@post.hollinsea.example',
      f_phone: dramaPhone(42),
      f_reason:
        'Tomasz has just moved to Low Fellgate and needs help finding English classes and getting his children into the school’s online system.',
      f_referrer: 'Kirsty Dunn, Low Fellgate Youth Project',
    },
  },
] as const;

const confidence = options([
  ['1', 'Not at all'],
  ['2', 'A little'],
  ['3', 'Fairly'],
  ['4', 'Very'],
]);

const firstAssessment = {
  sections: [
    {
      id: 's_now',
      title: 'How things are now',
      fields: [
        {
          id: 'f_online',
          type: 'single_choice',
          label: 'How confident are you doing things online?',
          required: true,
          classification: 'personal',
          options: confidence,
        },
        {
          id: 'f_device',
          type: 'multiple_choice',
          label: 'What do you have at home?',
          classification: 'personal',
          options: options([
            ['phone', 'A smartphone'],
            ['laptop', 'A laptop or computer'],
            ['tablet', 'A tablet'],
            ['broadband', 'Broadband'],
            ['none', 'None of these'],
          ]),
        },
        {
          id: 'f_people',
          type: 'single_choice',
          label: 'Do you have someone to ask when you are stuck?',
          classification: 'personal',
          options: options([
            ['yes', 'Yes'],
            ['sometimes', 'Sometimes'],
            ['no', 'No'],
          ]),
        },
      ],
    },
    {
      id: 's_want',
      title: 'What they want',
      fields: [
        {
          id: 'f_change',
          type: 'long_text',
          label: 'In their own words, what would they like to be different?',
          required: true,
          classification: 'personal',
          maxWords: 300,
        },
        {
          id: 'f_support',
          type: 'long_text',
          label: 'What would make it easier to come along?',
          classification: 'personal',
          maxWords: 150,
        },
      ],
    },
  ],
};

const checkIn = {
  sections: [
    {
      id: 's_check',
      title: 'How it is going',
      fields: [
        {
          id: 'f_online',
          type: 'single_choice',
          label: 'How confident are you doing things online?',
          required: true,
          classification: 'personal',
          options: confidence,
        },
        {
          id: 'f_better',
          type: 'long_text',
          label: 'What is better than last time?',
          classification: 'personal',
          maxWords: 200,
        },
        {
          id: 'f_next',
          type: 'long_text',
          label: 'What should we do next?',
          classification: 'personal',
          maxWords: 200,
        },
      ],
    },
  ],
};

type Note = readonly [
  days: number,
  kind: string,
  minutes: number | null,
  body: string,
  by?: Worker,
];

interface Told {
  readonly given: string;
  readonly family: string;
  readonly knownAs?: string;
  readonly pronouns?: string;
  readonly born: string;
  /** Where to email them, and only for someone who agreed to reminders. */
  readonly email?: string;
  readonly language?: string;
  readonly advice?: string;
  readonly emergency?: string;
  readonly address?: string;
  readonly service: 'support' | 'coaching';
  readonly worker: Worker | null;
  /** Someone else on it, who is not the one it is given to. */
  readonly also?: Worker;
  readonly priority: string;
  readonly source: string;
  readonly referrer?: string;
  readonly reason: string;
  readonly restriction?: string;
  readonly referred: number;
  readonly accepted?: number;
  readonly opened?: number;
  readonly review?: number;
  readonly notes?: readonly Note[];
  readonly goals?: readonly {
    readonly title: string;
    readonly detail?: string;
    readonly due: number;
    readonly ended?: readonly ['met' | 'partly_met', number];
    readonly actions: readonly (readonly [title: string, by: string, due: number, done?: number])[];
  }[];
  readonly appointments?: readonly (readonly [
    days: number,
    hour: number,
    kind: string,
    place: string,
    state: 'booked' | 'attended' | 'missed' | 'cancelled',
  ])[];
  readonly flags?: readonly (readonly [
    kind: string,
    level: 'note' | 'caution' | 'serious',
    detail: string,
    days: number,
    review: number,
  ])[];
  readonly assessments?: readonly (readonly [
    form: 'first' | 'check',
    days: number,
    finished: boolean,
    answers: Readonly<Record<string, unknown>>,
  ])[];
}

const told: readonly Told[] = [
  {
    given: 'Derek',
    family: 'Lowther',
    born: '1964-03-18',
    address: '14 Chapel Row\nEdderby Colliery',
    emergency: 'His sister, Joan Lowther',
    service: 'support',
    worker: 'owen',
    priority: 'normal',
    source: 'partner',
    referrer: 'Edderby Colliery Welfare Hall',
    reason:
      'Derek was made redundant in the spring after 31 years in the same warehouse. Every job he has seen asks for an online application and a CV by email, and he has neither. He would like to be working again by the summer.',
    referred: -96,
    accepted: -92,
    opened: -84,
    review: 12,
    notes: [
      [
        -91,
        'phone',
        15,
        'Rang to introduce myself. He is keen, and happy to come to the Welfare Hall. Mornings suit him best.',
      ],
      [
        -84,
        'meeting',
        60,
        'First meeting. He has a smartphone his sister gave him and uses it for calls only. Good with machinery and stock systems, and does not count that as computer experience. We made a list together of what he has actually done, and it filled two pages.',
      ],
      [
        -70,
        'meeting',
        75,
        'Set up an email address and sent the first one, to his sister. She answered while we were sitting there.',
      ],
      [
        -49,
        'meeting',
        60,
        'CV finished and saved in two places. He read it back and said it sounded like somebody he would hire.',
      ],
      [
        -28,
        'phone',
        10,
        'Two applications sent on his own this week. One of them wants a video interview, so we will practise.',
      ],
      [
        -13,
        'video',
        40,
        'Practice interview by video. Sound was fine, the light was behind him. Moved the chair and tried again.',
      ],
    ],
    goals: [
      {
        title: 'Apply for jobs online without help',
        detail: 'Find them, fill in the form, attach a CV and keep track of what has been sent.',
        due: 30,
        actions: [
          ['Set up an email address', 'owen', -70, -70],
          ['Write a CV together', 'owen', -45, -49],
          ['Send one application each week', 'client', 14],
          ['Practise a video interview', 'owen', -10, -13],
        ],
      },
      {
        title: 'Feel at home on a computer',
        due: 60,
        actions: [
          ['Join the Thursday session at the Welfare Hall', 'client', -30, -35],
          ['Lend a refurbished laptop', 'Brantmoor Digital Den', -2],
        ],
      },
    ],
    appointments: [
      [-84, 10, 'first', 'Edderby Colliery Welfare Hall', 'attended'],
      [-49, 10, 'support', 'Edderby Colliery Welfare Hall', 'attended'],
      [-35, 10, 'support', 'Edderby Colliery Welfare Hall', 'missed'],
      [2, 10, 'support', 'Edderby Colliery Welfare Hall', 'booked'],
      [12, 11, 'review', 'Edderby Colliery Welfare Hall', 'booked'],
    ],
    flags: [
      [
        'access',
        'note',
        'Hearing loss in his left ear. Sit to his right, and send a written note after a phone call.',
        -84,
        96,
      ],
    ],
    assessments: [
      [
        'first',
        -84,
        true,
        {
          f_online: '1',
          f_device: ['phone'],
          f_people: 'sometimes',
          f_change: 'I want to be back in work and I want to do the applying myself.',
          f_support: 'Somewhere I can walk to, in the mornings.',
        },
      ],
      [
        'check',
        -42,
        true,
        {
          f_online: '2',
          f_better: 'I have a CV and I can send an email.',
          f_next: 'Interviews. I have not had one since 1993.',
        },
      ],
    ],
  },
  {
    given: 'Amina',
    family: 'Yusuf',
    pronouns: 'she/her',
    born: '1991-11-02',
    language: 'Somali. Some English, and prefers to read a message than take a call.',
    service: 'support',
    worker: 'owen',
    also: 'ellie',
    priority: 'normal',
    source: 'school',
    referrer: 'Hollinsea Primary School, family support',
    reason:
      'Amina has three children at the school and has missed two parents’ evenings because the booking is online and in English. She has asked for help with the school’s app and with finding a class for herself.',
    referred: -31,
    accepted: -30,
    opened: -21,
    review: 69,
    notes: [
      [
        -29,
        'message',
        5,
        'Sent a short message in Somali through the interpreting service, with three times to choose from.',
      ],
      [
        -21,
        'meeting',
        60,
        'First meeting, with an interpreter. The app is on her phone but was set up in an old email address she cannot get into. The school will move it across.',
      ],
      [
        -6,
        'other_agency',
        10,
        'The school has moved the account. Parents’ evening is booked for all three children.',
        'ellie',
      ],
    ],
    goals: [
      {
        title: 'Use the school’s app on her own',
        due: 21,
        actions: [
          ['Ask the school to move the account', 'owen', -14, -6],
          ['Book the next parents’ evening', 'client', 9],
        ],
      },
      {
        title: 'Start an English class',
        due: 45,
        actions: [['Send the spring timetable', 'owen', -1]],
      },
    ],
    appointments: [
      [-21, 13, 'first', 'Hollinsea library', 'attended'],
      [5, 13, 'support', 'Hollinsea library', 'booked'],
    ],
    assessments: [
      [
        'first',
        -21,
        false,
        { f_online: '2', f_device: ['phone'], f_change: 'To know what the school is telling me.' },
      ],
    ],
  },
  {
    given: 'Kayleigh',
    family: 'Marsh',
    born: '1997-06-24',
    advice:
      'Never leave a voicemail and never write. Text only, between 9 and 3 on a weekday, and sign it from the library.',
    service: 'support',
    worker: 'ellie',
    priority: 'high',
    source: 'council',
    referrer: 'Council housing team',
    reason:
      'Kayleigh is planning to leave home and needs a phone, an email address and online accounts that nobody else can see. The housing team is helping with somewhere to live.',
    restriction: 'safeguarding',
    referred: -24,
    accepted: -24,
    opened: -23,
    review: 5,
    notes: [
      [
        -23,
        'meeting',
        45,
        'Met at the library as if for a computer class. Agreed how to be in touch and what to say if anyone asks.',
      ],
      [
        -16,
        'meeting',
        50,
        'New email address and a strong password, on the library’s computer and not on any device from home. Location sharing explained and turned off.',
      ],
      [
        -8,
        'other_agency',
        15,
        'Spoke to the housing team with Kayleigh’s agreement. They have a specialist adviser working with her.',
      ],
    ],
    goals: [
      {
        title: 'Accounts and a phone that are only hers',
        due: 7,
        actions: [
          ['Get a refurbished phone and a new number', 'ellie', 1],
          ['Change the bank’s contact details', 'client', 6],
        ],
      },
    ],
    appointments: [[1, 10, 'support', 'Hollinsea library', 'booked']],
    flags: [
      [
        'from_others',
        'serious',
        'At risk from someone she lives with. The housing team’s specialist adviser leads on her safety. Ring them first if she misses a meeting.',
        -23,
        5,
      ],
      ['contact', 'caution', 'Text only, and never from a number that says who we are.', -23, 5],
    ],
  },
  {
    given: 'Stanley',
    family: 'Hepple',
    born: '1941-09-09',
    service: 'support',
    worker: null,
    priority: 'normal',
    source: 'family',
    referrer: 'His granddaughter, Beth',
    reason:
      'Stan lives alone in Kettlewick and his surgery now takes appointments online. He would like to do it himself and to see his great-grandson on a video call.',
    knownAs: 'Stan',
    referred: -47,
    accepted: -44,
    notes: [
      [
        -44,
        'phone',
        10,
        'Rang to say he is on the list and that we are short of people in Kettlewick. He was very decent about it.',
        'nadia',
      ],
    ],
  },
  {
    given: 'Marjorie',
    family: 'Fenwick',
    born: '1952-01-30',
    service: 'support',
    worker: 'owen',
    priority: 'low',
    source: 'self',
    reason:
      'Marjorie runs the village newsletter by hand and would like to put it together on a computer before the printer retires.',
    referred: -140,
    accepted: -134,
    opened: -120,
    review: -11,
    notes: [
      [-120, 'meeting', 60, 'First meeting. She knows exactly how the page should look.'],
      [-88, 'meeting', 60, 'The spring issue, start to finish, on the library’s computer.'],
      [-52, 'meeting', 45, 'She did the summer issue at home and brought it to show me.'],
    ],
    goals: [
      {
        title: 'Make the newsletter on a computer',
        due: -20,
        ended: ['met', -52],
        actions: [['Lay out one issue together', 'owen', -88, -88]],
      },
      {
        title: 'Keep the subscribers’ list safely',
        due: -5,
        actions: [['Look at the options together', 'owen', -12]],
      },
    ],
  },
  {
    given: 'Jamie',
    family: 'Trewick',
    pronouns: 'they/them',
    born: '2004-04-14',
    service: 'support',
    worker: null,
    priority: 'high',
    source: 'partner',
    referrer: 'Hollinsea Makerspace',
    reason:
      'Jamie volunteers with us on Saturdays and has just lost their flat-share. They need to sort out post, a bank account and job applications while they stay with a friend.',
    referred: -2,
  },
  {
    given: 'Gloria',
    family: 'Adeyemi',
    born: '1978-08-05',
    email: 'gloria.adeyemi@post.hollinsea.example',
    service: 'coaching',
    worker: 'ellie',
    priority: 'normal',
    source: 'website',
    reason: 'Gloria has started a cleaning business and wants to send invoices from her phone.',
    referred: -40,
    accepted: -38,
    opened: -33,
    review: 57,
    notes: [
      [-33, 'meeting', 45, 'Chose a free invoicing app and made the first invoice.'],
      [-12, 'phone', 10, 'Paid for the first time through the app. She is telling everyone.'],
    ],
    goals: [
      {
        title: 'Send invoices and see who has paid',
        due: 20,
        actions: [['Set up reminders for late payers', 'client', 8]],
      },
    ],
    appointments: [
      [3, 10, 'support', 'Brantmoor Enterprise Hub', 'booked'],
      [8, 14, 'group', 'Brantmoor Enterprise Hub', 'booked'],
    ],
  },
];

/** Reasons for the rest, by service, used in turn. */
const reasons = {
  support: [
    'Would like help to fill in forms online and to keep on top of letters.',
    'Has moved into the area and does not know anyone yet. Would like to join something local.',
    'Wants to go back to college and needs help with the application.',
    'Has been caring for a parent and wants to pick up the threads of work again.',
    'Needs help to compare energy deals, which are all online now.',
    'Would like to learn enough to help the children with their homework.',
  ],
  coaching: [
    'Wants to learn to use a new tablet.',
    'Would like to put family photographs somewhere safe.',
    'Needs to use a spreadsheet for a new job.',
    'Would like to sell at the craft market and online.',
  ],
} as const;

const routine = [
  'Good session. We picked up where we left off and set one thing to try before next time.',
  'Rang to see how the week went. Going well, with one question about passwords.',
  'Worked through the form together and sent it off.',
  'Practised twice, then did it alone the third time.',
  'Talked about what comes next and who to ask when we finish.',
] as const;

const endings = [
  ['done', 'Did what they set out to do and knows where to come back to.'],
  ['done', 'Finished the plan. Now comes to the drop-in as a volunteer.'],
  ['done', 'All goals met. They were pleased, and so were we.'],
  ['passed_on', 'Introduced to the college’s adult learning team, who will take it from here.'],
  ['lost_touch', 'Three calls and a letter with no answer. The door is open.'],
  ['moved_away', 'Moved to be nearer family. Passed on the details of a similar service there.'],
  ['chose_to_stop', 'Has enough to be going on with and asked to stop there.'],
] as const;

const sources = ['self', 'partner', 'website', 'family', 'council', 'self', 'health'] as const;
const declines = ['outside_area', 'not_right', 'no_answer'] as const;

/** The same made-up choice every time the seed runs. */
function chooser(start: number) {
  let state = start;
  return (below: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % below;
  };
}

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export async function writeCases(writer: PartWriter): Promise<void> {
  const { client, insert, tenant, tenantId, written } = writer;
  const member = (given: string) => {
    const index = tenant.staff.findIndex(([name]) => name === given);
    const id = written['app.membership']?.[index];
    if (index < 0 || id === undefined) throw new Error(`${tenant.name} has no ${given}.`);
    return id;
  };
  const staff = { nadia: member('Nadia'), owen: member('Owen'), ellie: member('Ellie') };
  const admin = writer.member('tenant_admin');
  const byAdmin = { created_by: admin, updated_by: admin };
  const choose = chooser(20_261);

  const { rows: frameworks } = await client.query<{ framework: string; id: string; name: string }>(
    `SELECT f.id AS framework, o.id, o.name
       FROM impact.framework f
       JOIN impact.outcome o ON o.tenant_id = f.tenant_id AND o.framework_id = f.id
      WHERE f.tenant_id = $1 AND f.name = 'Connected communities'
      ORDER BY o.position`,
    [tenantId],
  );
  const framework = frameworks[0]?.framework;
  if (framework === undefined) throw new Error('The demo funder has no framework for its cases.');

  const team = await insert('app.team', {
    tenant_id: tenantId,
    name: 'Support intake',
    ...byAdmin,
  });
  for (const id of [staff.nadia, staff.ellie]) {
    await insert('app.team_member', {
      tenant_id: tenantId,
      team_id: team,
      membership_id: id,
      ...byAdmin,
    });
  }

  // The form on the website, and what has come in from it this week.
  const parsed = (definition: unknown) => {
    const result = parseDefinition(definition);
    if (!result.success) throw new Error('A demo form is not a valid form.');
    return JSON.stringify(result.data);
  };
  const formId = await insert('forms.form', {
    tenant_id: tenantId,
    kind: 'interest',
    title: 'Ask for one-to-one support',
    description: 'For yourself, or for someone who has said you may ask for them.',
    respondents: 'both',
    opens_at: at(-460, 9),
    retention_months: 12,
    confirmation_message: 'Thank you. We ring within five working days.',
    ...byAdmin,
  });
  const configId = await insert('app.config_version', {
    tenant_id: tenantId,
    entity_type: 'forms.form',
    entity_id: formId,
    version: 1,
    author_id: admin,
    diff: '{}',
  });
  const formVersion = await insert('forms.form_version', {
    tenant_id: tenantId,
    form_id: formId,
    version: 1,
    status: 'published',
    definition: parsed(referralForm),
    published_by: admin,
    config_version_id: configId,
    ...byAdmin,
  });
  await backdated(client, [['forms.response', 'keep_response']], async () => {
    for (const [index, { days, answers }] of formReferrals.entries()) {
      const submitted = at(days, 19, 24);
      const retain = new Date(submitted);
      retain.setUTCMonth(retain.getUTCMonth() + 12);
      await insert('forms.response', {
        tenant_id: tenantId,
        form_id: formId,
        form_version_id: formVersion,
        route: 'anonymous',
        status: 'submitted',
        answers: JSON.stringify(answers),
        submitted_at: submitted,
        retain_until: retain,
        idempotency_key_hash: digest(`referral key ${String(index)}`),
        request_hash: digest(`referral request ${String(index)}`),
        proof_hash: digest(`referral proof ${tenantId} ${String(index)}`),
      });
    }
  });

  const services = {
    support: await insert('cases.service', {
      tenant_id: tenantId,
      name: 'One-to-one support',
      description:
        'A named worker for up to nine months, for people who want to change something and could do with someone alongside.',
      opens_to: 'people_on_it',
      intake_team_id: team,
      wait_days: 28,
      contact_days: 28,
      review_days: 90,
      framework_id: framework,
      form_id: formId,
      form_fields: JSON.stringify({
        givenName: 'f_given',
        familyName: 'f_family',
        email: 'f_email',
        phone: 'f_phone',
        reason: 'f_reason',
        referrer: 'f_referrer',
      }),
      position: 0,
      ...byAdmin,
    }),
    coaching: await insert('cases.service', {
      tenant_id: tenantId,
      name: 'Digital coaching',
      description: 'A few sessions with a coach to learn one thing well.',
      opens_to: 'everyone',
      wait_days: 14,
      contact_days: 28,
      review_days: 60,
      keep_months: 36,
      // One-to-one support sends none: its name on a screen could put someone at risk.
      reminder_days: 2,
      framework_id: framework,
      position: 1,
      ...byAdmin,
    }),
  };

  const assessment = async (name: string, purpose: string, definition: unknown) => {
    const id = await insert('cases.assessment_form', {
      tenant_id: tenantId,
      name,
      purpose,
      ...byAdmin,
    });
    return insert('cases.assessment_version', {
      tenant_id: tenantId,
      form_id: id,
      version: 1,
      definition: parsed(definition),
      published_at: at(-458, 11),
      updated_by: admin,
    });
  };
  const versions = {
    first: await assessment(
      'First meeting',
      'Where someone is starting from and what they want to change.',
      firstAssessment,
    ),
    check: await assessment(
      'Check-in',
      'The same question about confidence, asked again.',
      checkIn,
    ),
  };

  const references = new Set<string>();
  const reference = () => {
    for (;;) {
      const drawn = Array.from({ length: 6 }, () => LETTERS[choose(LETTERS.length)]).join('');
      const made = `${drawn.slice(0, 3)}-${drawn.slice(3)}`;
      if (!references.has(made)) {
        references.add(made);
        return made;
      }
    }
  };

  let people = 0;
  const addCase = async (input: {
    readonly person: Omit<
      Told,
      'worker' | 'also' | 'notes' | 'goals' | 'appointments' | 'flags' | 'assessments'
    >;
    readonly worker: string | null;
    readonly state: 'referred' | 'waiting' | 'open' | 'closed' | 'declined';
    readonly ended?: { readonly days: number; readonly reason: string; readonly summary: string };
    /** The step before opening, for one that was accepted and never opened. */
    readonly by: string;
  }) => {
    const { person, worker, state, ended, by } = input;
    const service = services[person.service];
    const added = { created_by: by, updated_by: by };
    const phone = dramaPhone(60 + people);
    people += 1;
    const clientId = await insert('cases.client', {
      tenant_id: tenantId,
      given_name: person.given,
      family_name: person.family,
      known_as: person.knownAs ?? '',
      pronouns: person.pronouns ?? '',
      born_on: person.born,
      email: person.email ?? '',
      email_reminders: person.email !== undefined,
      phone,
      address: person.address ?? '',
      language: person.language ?? '',
      contact_advice: person.advice ?? '',
      emergency_contact: person.emergency ?? '',
      created_at: at(person.referred, 10),
      ...added,
    });
    const restricted = person.service === 'support';
    const caseId = await insert('cases.case', {
      tenant_id: tenantId,
      reference: reference(),
      client_id: clientId,
      service_id: service,
      state,
      restricted,
      restriction_reason: person.restriction ?? null,
      priority: person.priority,
      referral_reason: person.reason,
      referral_source: person.source,
      referred_on: dateFromNow(person.referred),
      referrer: person.referrer ?? '',
      opened_on: person.opened === undefined ? null : dateFromNow(person.opened),
      closed_on: ended === undefined ? null : dateFromNow(ended.days),
      end_reason: ended?.reason ?? null,
      end_summary: ended?.summary ?? '',
      review_on:
        person.review === undefined || state !== 'open' ? null : dateFromNow(person.review),
      created_at: at(person.referred, 10),
      ...added,
    });
    const access = (kind: 'assigned' | 'named', who: Record<string, string>) =>
      insert('cases.case_access', {
        tenant_id: tenantId,
        case_id: caseId,
        kind,
        ...who,
        created_at: at(person.accepted ?? person.referred, 11),
        created_by: by,
      });
    if (restricted) await access('named', { team_id: team });
    if (worker !== null) await access('assigned', { membership_id: worker });

    const event = (days: number, values: Record<string, string | null>) =>
      insert('cases.case_event', {
        tenant_id: tenantId,
        case_id: caseId,
        service_id: service,
        happened_on: dateFromNow(days),
        created_at: at(days, 11),
        created_by: by,
        ...values,
      });
    const step = (days: number, from: string | null, to: string) =>
      event(days, { kind: 'state', from_state: from, to_state: to });
    await step(person.referred, null, 'referred');
    let from = 'referred';
    if (person.accepted !== undefined) {
      await step(person.accepted, from, 'waiting');
      from = 'waiting';
    }
    if (worker !== null) {
      await event(person.opened ?? person.accepted ?? person.referred, {
        kind: 'assigned',
        membership_id: worker,
      });
    }
    if (person.opened !== undefined) {
      await step(person.opened, from, 'open');
      from = 'open';
    }
    if (ended !== undefined) await step(ended.days, from, state);
    return caseId;
  };

  const note = (
    caseId: string,
    by: string,
    [days, kind, minutes, body]: Note,
    minute = Math.abs(days * 7) % 60,
  ) => {
    const happened = at(workday(days), 9 + (Math.abs(days) % 7), minute);
    return insert('cases.contact', {
      tenant_id: tenantId,
      case_id: caseId,
      kind,
      happened_at: happened,
      minutes,
      body,
      with_client: !['other_agency', 'note', 'attempted'].includes(kind),
      created_at: new Date(happened.getTime() + 90 * 60_000),
      created_by: by,
    });
  };

  await backdated(
    client,
    [
      'client',
      'case',
      'case_access',
      'case_event',
      'contact',
      'goal',
      'action',
      'appointment',
      'flag',
      'assessment',
    ].map((table) => [`cases.${table}`, 'set_created_at'] as const),
    async () => {
      for (const person of told) {
        const worker = person.worker === null ? null : staff[person.worker];
        const caseId = await addCase({
          person,
          worker,
          state:
            person.opened !== undefined
              ? 'open'
              : person.accepted !== undefined
                ? 'waiting'
                : 'referred',
          by: staff.nadia,
        });
        const by = worker ?? staff.nadia;
        if (person.also !== undefined) {
          await insert('cases.case_access', {
            tenant_id: tenantId,
            case_id: caseId,
            kind: 'named',
            membership_id: staff[person.also],
            created_by: staff.nadia,
          });
        }
        for (const line of person.notes ?? []) {
          await note(caseId, line[4] === undefined ? by : staff[line[4]], line);
        }
        for (const goal of person.goals ?? []) {
          const goalId = await insert('cases.goal', {
            tenant_id: tenantId,
            case_id: caseId,
            title: goal.title,
            detail: goal.detail ?? '',
            state: goal.ended?.[0] ?? 'active',
            due_on: dateFromNow(goal.due),
            ended_on: goal.ended === undefined ? null : dateFromNow(goal.ended[1]),
            created_at: at(person.opened ?? 0, 12),
            created_by: by,
            updated_by: by,
          });
          for (const [order, [title, who, due, done]] of goal.actions.entries()) {
            const colleague = who === 'owen' || who === 'ellie' || who === 'nadia';
            await insert('cases.action', {
              tenant_id: tenantId,
              case_id: caseId,
              goal_id: goalId,
              title,
              done_by: colleague ? 'staff' : who === 'client' ? 'client' : 'other',
              membership_id: colleague ? staff[who] : null,
              other_name: colleague || who === 'client' ? '' : who,
              due_on: dateFromNow(due),
              done_on: done === undefined ? null : dateFromNow(done),
              created_at: at(person.opened ?? 0, 12, order),
              created_by: by,
              updated_by: by,
            });
          }
        }
        for (const [days, hour, kind, place, state] of person.appointments ?? []) {
          await insert('cases.appointment', {
            tenant_id: tenantId,
            case_id: caseId,
            kind,
            starts_at: at(days < 0 ? workday(days) : workday(days + 2), hour),
            minutes: 60,
            place,
            membership_id: by,
            state,
            created_by: by,
            updated_by: by,
          });
        }
        for (const [kind, level, detail, days, review] of person.flags ?? []) {
          await insert('cases.flag', {
            tenant_id: tenantId,
            case_id: caseId,
            kind,
            level,
            detail,
            review_on: dateFromNow(review),
            created_at: at(days, 15),
            created_by: by,
          });
        }
        for (const [form, days, finished, answers] of person.assessments ?? []) {
          await insert('cases.assessment', {
            tenant_id: tenantId,
            case_id: caseId,
            version_id: versions[form],
            answers: JSON.stringify(answers),
            done_on: dateFromNow(days),
            finished_at: finished ? at(days, 16) : null,
            created_at: at(days, 14),
            created_by: by,
            updated_by: by,
          });
        }
      }

      // Everyone else, busier month by month.
      for (let nth = 0, day = -452; day < -10; nth += 1) {
        const service = nth % 3 === 2 ? 'coaching' : 'support';
        const worker = nth % 5 === 4 ? staff.nadia : nth % 2 === 0 ? staff.owen : staff.ellie;
        const declined = nth % 11 === 7;
        const accepted = day + 1 + choose(5);
        const opened = accepted + 3 + choose(service === 'support' ? 34 : 12);
        const closed = opened + 45 + choose(service === 'support' ? 190 : 60);
        const isOpen = !declined && opened < -1;
        const isClosed = isOpen && closed < -2;
        const list = reasons[service];
        const person = {
          given: givenNames[(nth * 17 + 5) % givenNames.length] ?? 'Alex',
          family: familyNames[(nth * 23 + 11) % familyNames.length] ?? 'Reed',
          born: `${String(1938 + choose(68))}-${String(1 + choose(12)).padStart(2, '0')}-${String(1 + choose(28)).padStart(2, '0')}`,
          service,
          priority: ['normal', 'normal', 'low', 'normal', 'high'][nth % 5] ?? 'normal',
          source: sources[nth % sources.length] ?? 'self',
          reason: list[nth % list.length] ?? list[0],
          referred: day,
          ...(declined ? {} : { accepted }),
          ...(isOpen ? { opened } : {}),
          review: 10 + choose(70),
        } as const;
        const ending = endings[choose(endings.length)] ?? endings[0];
        const caseId = await addCase({
          person,
          worker: declined || !isOpen ? null : worker,
          state: declined ? 'declined' : isClosed ? 'closed' : isOpen ? 'open' : 'waiting',
          ...(declined
            ? {
                ended: {
                  days: day + 2,
                  reason: declines[nth % declines.length] ?? declines[0],
                  summary: 'Explained why, and passed on two other places to try.',
                },
              }
            : isClosed
              ? { ended: { days: closed, reason: ending[0], summary: ending[1] } }
              : {}),
          by: staff.nadia,
        });
        if (isOpen) {
          const until = isClosed ? closed : -2 - choose(16);
          for (let on = opened, turn = 0; on <= until; on += 19 + choose(9), turn += 1) {
            await note(caseId, worker, [
              on,
              turn % 3 === 1 ? 'phone' : 'meeting',
              turn % 3 === 1 ? 10 : 45,
              turn === 0
                ? 'First meeting. Talked about what they want to change and how we will work.'
                : (routine[(nth + turn) % routine.length] ?? routine[0]),
            ]);
          }
        }
        if (isClosed) {
          for (const [index, outcome] of frameworks.entries()) {
            if ((nth + index) % 3 === 2) continue;
            await insert('cases.outcome', {
              tenant_id: tenantId,
              case_id: caseId,
              framework_id: framework,
              outcome_id: outcome.id,
              name: outcome.name,
              result:
                ending[0] === 'done'
                  ? (['reached', 'reached', 'partly'] as const)[choose(3)]
                  : (['partly', 'not_reached'] as const)[choose(2)],
              updated_by: worker,
            });
          }
        }
        day += Math.max(3, 9 - Math.floor(nth / 12)) - choose(3);
      }
      // Checked now, so that the time stamps can be turned back on.
      await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      await client.query('SET CONSTRAINTS ALL DEFERRED');
    },
  );
}
