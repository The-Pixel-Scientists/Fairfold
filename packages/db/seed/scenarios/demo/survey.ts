// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's standalone forms (ADR 0051), one of each kind. The one
// with answers is the yearly grantee feedback survey: anonymous, so grantees
// say what they think of the funder, and open since the autumn. The others
// show what else a funder runs through Forms: a briefing registration with
// places that run out, a workshop with people waiting for a seat, an enquiry
// form two members work through, an expression of interest, a partner
// consultation and a monthly count that asks for one of the funder's
// indicators. The people who answered those are invented, at example.org
// addresses, or are the demo's own applicants. Every time is counted from the
// day the seed runs; the response table stamps its own times on insert, so the seed turns that
// trigger off for its own transaction, as desk.ts does.

import { createHash } from 'node:crypto';

import { parseDefinition, questionFromIndicator } from '@pixel-scientists/domain/forms';
import type { MeasureUnit } from '@pixel-scientists/domain/forms';

import type { PartWriter } from '../wave1/write.ts';
import { backdated, OFFICER, staffMember } from './desk.ts';

const DAY = 86_400_000;
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY);

const options = (pairs: readonly (readonly [string, string])[]) =>
  pairs.map(([value, label]) => ({ value, label }));

const scale = options([
  ['5', 'Very good'],
  ['4', 'Good'],
  ['3', 'Neither good nor poor'],
  ['2', 'Poor'],
  ['1', 'Very poor'],
]);

const feedback = {
  sections: [
    {
      id: 's_working',
      title: 'Working with us this year',
      fields: [
        {
          id: 'f_intro',
          type: 'content',
          body: 'Eight questions, about five minutes. We do not ask your name or your organisation, we only publish totals, and nothing you say here affects a grant now or later.',
        },
        {
          id: 'f_fund',
          type: 'dropdown',
          label: 'Which fund is your grant from?',
          required: true,
          classification: 'internal',
          options: options([
            ['digital', 'Digital Inclusion Fund'],
            ['skills', 'Skills for Tomorrow Fund'],
            ['makers', 'Young Makers Fund'],
            ['prize', 'Coast Code Prize'],
            ['challenge', 'Net Zero Coast Challenge'],
          ]),
        },
        {
          id: 'f_apply',
          type: 'single_choice',
          label: 'How was applying, for the size of the grant?',
          required: true,
          classification: 'internal',
          options: scale,
        },
        {
          id: 'f_decision',
          type: 'single_choice',
          label: 'How clear were we about why we decided as we did?',
          required: true,
          classification: 'internal',
          options: scale,
        },
        {
          id: 'f_understand',
          type: 'single_choice',
          label: 'How well do we understand your work and the people you work with?',
          required: true,
          classification: 'internal',
          options: scale,
        },
        {
          id: 'f_reporting',
          type: 'single_choice',
          label: 'Is what we ask you to report in proportion to the grant?',
          required: true,
          classification: 'internal',
          options: options([
            ['less', 'We could report more'],
            ['right', 'About right'],
            ['more', 'It is too much'],
          ]),
        },
        {
          id: 'f_help',
          type: 'multiple_choice',
          label: 'Apart from money, what helped most?',
          hint: 'Choose up to three.',
          classification: 'internal',
          maxSelections: 3,
          options: options([
            ['officer', 'Time with our grants officer'],
            ['peers', 'Meeting other grantees'],
            ['flex', 'Changing the plan when we needed to'],
            ['training', 'Training and briefings'],
            ['intro', 'Introductions to other funders'],
            ['none', 'Nothing beyond the money'],
          ]),
        },
        {
          id: 'f_recommend',
          type: 'yes_no',
          label: 'Would you tell a similar organisation to apply to us?',
          required: true,
          classification: 'internal',
        },
        {
          id: 'f_better',
          type: 'long_text',
          label: 'One thing we could do better',
          classification: 'internal',
          maxWords: 200,
        },
      ],
    },
  ],
};

type Answer = readonly [
  fund: string,
  apply: number,
  decision: number,
  understand: number,
  reporting: 'less' | 'right' | 'more',
  help: readonly string[],
  recommend: boolean,
  better: string | null,
  days: number,
];

/** Each response, with the day it came in counted from seeding. */
const responses: readonly Answer[] = [
  [
    'digital',
    4,
    3,
    5,
    'right',
    ['officer', 'flex'],
    true,
    'Tell us the decision date at the start, not after the panel.',
    -62,
  ],
  ['digital', 5, 4, 4, 'right', ['peers', 'training'], true, null, -61],
  [
    'skills',
    3,
    2,
    3,
    'more',
    ['officer'],
    true,
    'The budget template does not fit a project that runs across two school years.',
    -60,
  ],
  [
    'makers',
    5,
    5,
    5,
    'right',
    ['peers', 'intro', 'officer'],
    true,
    'The makers meet-up in March was the best afternoon of the year.',
    -58,
  ],
  [
    'digital',
    4,
    4,
    4,
    'more',
    ['flex'],
    true,
    'Quarterly figures are a lot for a volunteer-run group. Twice a year would do.',
    -57,
  ],
  ['prize', 4, 3, 3, 'less', ['training'], true, null, -55],
  [
    'skills',
    2,
    2,
    3,
    'more',
    ['none'],
    false,
    'We heard nothing for eleven weeks and then had five days to accept.',
    -54,
  ],
  ['digital', 5, 4, 5, 'right', ['officer', 'peers'], true, null, -52],
  [
    'challenge',
    3,
    4,
    4,
    'right',
    ['training', 'intro'],
    true,
    'The stage two brief came late. A timetable for all three stages up front would help.',
    -51,
  ],
  ['makers', 4, 4, 4, 'right', ['flex', 'officer'], true, null, -49],
  [
    'digital',
    4,
    5,
    4,
    'right',
    ['officer'],
    true,
    'Being able to move money between lines without a form saved us a month.',
    -47,
  ],
  [
    'skills',
    3,
    3,
    2,
    'more',
    ['peers'],
    true,
    'Please visit. The project is easier to see than to describe.',
    -46,
  ],
  ['digital', 5, 4, 4, 'less', ['peers', 'training'], true, null, -44],
  [
    'prize',
    5,
    5,
    4,
    'right',
    ['intro'],
    true,
    'The judges’ notes were the most useful feedback we have had from any funder.',
    -42,
  ],
  ['makers', 3, 3, 4, 'right', ['officer'], true, null, -41],
  [
    'digital',
    4,
    3,
    4,
    'right',
    ['flex'],
    true,
    'Say in the guidance that you fund volunteer expenses. We nearly left them out.',
    -39,
  ],
  ['challenge', 4, 4, 5, 'right', ['peers', 'officer', 'intro'], true, null, -37],
  [
    'skills',
    4,
    4,
    3,
    'more',
    ['training'],
    true,
    'One login for the portal and the reports would be easier for our treasurer.',
    -36,
  ],
  ['digital', 2, 3, 3, 'right', ['none'], false, null, -34],
  ['makers', 5, 4, 5, 'right', ['peers', 'flex'], true, null, -33],
  [
    'digital',
    4,
    4,
    4,
    'right',
    ['officer', 'training'],
    true,
    'The phone call before the application was what made us apply.',
    -31,
  ],
  ['skills', 4, 3, 4, 'right', ['flex'], true, null, -29],
  ['prize', 3, 4, 3, 'less', ['training'], true, null, -28],
  [
    'digital',
    5,
    5,
    5,
    'right',
    ['officer', 'peers', 'flex'],
    true,
    'Keep the grantee lunches.',
    -26,
  ],
];

interface Sent {
  readonly days: number;
  readonly answers: Readonly<Record<string, string | number>>;
  /** How far staff have got; `new` with nobody when left out. */
  readonly followUp?: 'in_hand' | 'done';
  readonly who?: 'manager' | 'officer';
  readonly note?: string;
}

const person = (name: string) => ({
  f_name: name,
  f_email: `${name.toLowerCase().replaceAll(/[^a-z]+/g, '.')}@example.org`,
});

/** Most book in the first few days, and a few more after the reminder. */
const bookedOn = [
  -19, -19, -19, -19, -19, -18, -18, -18, -18, -17, -17, -17, -16, -16, -15, -13, -12, -9, -9, -9,
  -9, -8, -8, -6, -5, -5, -3, -1,
];

/** Who booked for the briefing, and which session: 28 of its 30 places. */
const bookings: readonly Sent[] = (
  [
    ['Marian Oakes', 'Brantmoor Parents Forum', 'morning'],
    ['Dilip Anand', 'Kettlewick Credit Union', 'evening'],
    ['Shona Petrie', '', 'evening'],
    ['Colin Wardle', 'Edderby Colliery Welfare Hall', 'morning'],
    ['Aisling Byrne', 'Hollinsea Deaf Club', 'morning'],
    ['Tomasz Zielinski', '', 'evening'],
    ['Ruth Castleford', 'Pit Lane Women in Engineering', 'evening'],
    ['Joel Fenn', 'Hollinsea Sea Cadets', 'evening'],
    ['Nadia Hussain', 'Low Fellgate Youth Project', 'morning'],
    ['Graham Teal', '', 'evening'],
    ['Iona Marsh', 'Coldwell Staithes Coastal Rangers', 'evening'],
    ['Pete Lowther', 'Coldwell Staithes Men in Sheds', 'evening'],
    ['Yewande Cole', 'Hollinsea Makerspace', 'morning'],
    ['Barbara Niven', 'Kettlewick Library Friends', 'morning'],
    ['Owen Pritchard', '', 'evening'],
    ['Sunita Rao', 'Brantmoor Enterprise Hub', 'evening'],
    ['Liam Garrick', '', 'evening'],
    ['Edith Thorne', 'Edderby Colliery Learning Partnership', 'morning'],
    ['Karim Nasser', 'Hollinsea Makerspace', 'evening'],
    ['Bronwen Hale', '', 'evening'],
    ['Stuart Pike', 'Brantmoor Parents Forum', 'evening'],
    ['Agnes Dunmore', 'Kettlewick Library Friends', 'morning'],
    ['Femi Adeyemi', 'Low Fellgate Youth Project', 'evening'],
    ['Hazel Corrie', '', 'evening'],
    ['Martin Eade', 'Hollinsea Sea Cadets', 'morning'],
    ['Zara Whitlock', '', 'evening'],
    ['Donald Skene', 'Edderby Colliery Welfare Hall', 'evening'],
    ['Priya Lall', 'Kettlewick Credit Union', 'evening'],
  ] as const
).map(([name, organisation, session], index) => ({
  days: bookedOn[index] ?? -1,
  answers: {
    ...person(name),
    ...(organisation !== '' && { f_org: organisation }),
    f_session: session,
    ...(name === 'Aisling Byrne' && { f_needs: 'A British Sign Language interpreter, please.' }),
    ...(name === 'Barbara Niven' && { f_needs: 'Could you send the slides beforehand?' }),
  },
}));

/** What people have asked, and how far each answer has got. */
const enquiries: readonly Sent[] = [
  {
    days: -18,
    answers: {
      ...person('Lorna Kidd'),
      f_fund: 'digital',
      f_question: 'We are a parent group with no constitution yet. Can we still apply?',
    },
    followUp: 'done',
    who: 'officer',
    note: 'Rang Lorna. Sent the model constitution and the September dates.',
  },
  {
    days: -16,
    answers: {
      ...person('Ibrahim Sesay'),
      f_fund: 'skills',
      f_question: 'Does the fund pay for travel to a college outside the area?',
    },
    followUp: 'done',
    who: 'manager',
    note: 'Yes, where there is no nearer course. Told Ibrahim, and it should go in the guidance.',
  },
  {
    days: -11,
    answers: {
      ...person('Wendy Marlow'),
      f_fund: 'makers',
      f_question: 'Our match funding falls through if we are not told by the end of February.',
    },
    followUp: 'in_hand',
    who: 'manager',
    note: 'Asked the panel chair whether the date can move. Reply due on Friday.',
  },
  {
    days: -7,
    answers: {
      ...person('Craig Tulloch'),
      f_fund: 'unsure',
      f_question:
        'We run a boxing gym and want to open a homework room above it. Which fund is closest?',
    },
    followUp: 'in_hand',
    who: 'officer',
  },
  {
    days: -4,
    answers: {
      ...person('Mei Lin Foster'),
      f_fund: 'digital',
      f_question: 'Can one grant cover two villages if a different group runs each half?',
    },
  },
  {
    days: -2,
    answers: {
      ...person('Hamish Orr'),
      f_fund: 'skills',
      f_question: 'Is there a version of the application form in large print?',
    },
  },
  {
    days: -1,
    answers: {
      ...person('Tanya Birch'),
      f_fund: 'unsure',
      f_question: 'We applied two years ago and were turned down. Does that count against us?',
    },
  },
];

/** The other kinds, each with a definition and whether it is published. */
const others = [
  {
    kind: 'registration',
    title: 'Applicant briefing: register for a place',
    description:
      'An online briefing before each round opens: what we fund, how to apply and questions answered.',
    respondents: 'both',
    published: true,
    limit: 30,
    closedMessage:
      'Every place has gone. We record both sessions and put them on our website the week after.',
    followUp: false,
    sent: bookings,
    definition: {
      sections: [
        {
          id: 's_place',
          title: 'Your place',
          fields: [
            {
              id: 'f_name',
              type: 'short_text',
              label: 'Your name',
              required: true,
              identity: true,
              classification: 'personal',
            },
            {
              id: 'f_email',
              type: 'email',
              label: 'Email address',
              required: true,
              identity: true,
              classification: 'personal',
            },
            { id: 'f_org', type: 'short_text', label: 'Organisation', classification: 'internal' },
            {
              id: 'f_session',
              type: 'single_choice',
              label: 'Which session?',
              required: true,
              classification: 'internal',
              options: options([
                ['morning', 'Tuesday morning, 10am'],
                ['evening', 'Thursday evening, 6pm'],
              ]),
            },
            {
              id: 'f_needs',
              type: 'long_text',
              label: 'Anything we should know to make the session work for you?',
              classification: 'internal',
              maxWords: 100,
            },
          ],
        },
      ],
    },
  },
  {
    kind: 'enquiry',
    title: 'Ask us about a grant',
    description: 'Questions before you apply. A grants officer answers within five working days.',
    respondents: 'both',
    published: true,
    limit: null,
    closedMessage: '',
    followUp: true,
    sent: enquiries,
    definition: {
      sections: [
        {
          id: 's_question',
          title: 'Your question',
          fields: [
            {
              id: 'f_name',
              type: 'short_text',
              label: 'Your name',
              required: true,
              identity: true,
              classification: 'personal',
            },
            {
              id: 'f_email',
              type: 'email',
              label: 'Email address',
              required: true,
              identity: true,
              classification: 'personal',
            },
            {
              id: 'f_fund',
              type: 'dropdown',
              label: 'Which fund is it about?',
              classification: 'internal',
              options: options([
                ['digital', 'Digital Inclusion Fund'],
                ['skills', 'Skills for Tomorrow Fund'],
                ['makers', 'Young Makers Fund'],
                ['unsure', 'Not sure yet'],
              ]),
            },
            {
              id: 'f_question',
              type: 'long_text',
              label: 'Your question',
              required: true,
              classification: 'internal',
              maxWords: 300,
            },
          ],
        },
      ],
    },
  },
  {
    kind: 'interest',
    title: 'Tell us your idea: Young Makers Fund 2027',
    description: 'A short first step. If your idea fits, we invite you to a full application.',
    respondents: 'signed_in',
    published: false,
    limit: null,
    closedMessage: '',
    followUp: true,
    sent: [],
    definition: {
      sections: [
        {
          id: 's_idea',
          title: 'Your idea',
          fields: [
            {
              id: 'f_title',
              type: 'short_text',
              label: 'What is your idea called?',
              required: true,
              classification: 'internal',
            },
            {
              id: 'f_summary',
              type: 'long_text',
              label: 'What will young people make, and who will they make it with?',
              required: true,
              classification: 'internal',
              maxWords: 250,
            },
            {
              id: 'f_amount',
              type: 'currency',
              label: 'Roughly how much will you ask for?',
              classification: 'internal',
            },
          ],
        },
      ],
    },
  },
  {
    kind: 'survey',
    title: 'Strategy 2028 to 2032: consultation with partners',
    description:
      'Before we set our next strategy we are asking the councils, schools and charities we work with what has changed.',
    respondents: 'signed_in',
    published: false,
    limit: null,
    closedMessage: '',
    followUp: false,
    sent: [],
    definition: {
      sections: [
        {
          id: 's_change',
          title: 'What has changed',
          fields: [
            {
              id: 'f_change',
              type: 'long_text',
              label: 'What is the biggest change in your area in the last five years?',
              required: true,
              classification: 'internal',
              maxWords: 300,
            },
            {
              id: 'f_priority',
              type: 'multiple_choice',
              label: 'Where should we put more money?',
              hint: 'Choose up to two.',
              classification: 'internal',
              maxSelections: 2,
              options: options([
                ['digital', 'Getting online'],
                ['skills', 'Skills and work'],
                ['young', 'Young people'],
                ['climate', 'Climate and the coast'],
                ['older', 'Older people living well'],
              ]),
            },
          ],
        },
      ],
    },
  },
] as const;

/** How many sessions each group ran in the month, one group a row, by the day it answered. */
const counted: readonly (readonly [group: string, sessions: number, days: number])[] = [
  ['Hollinsea Makerspace', 3, -17],
  ['Brantmoor Parents Forum', 2, -17],
  ['Kettlewick Library Friends', 4, -16],
  ['Low Fellgate Youth Project', 2, -15],
  ['Hollinsea Deaf Club', 1, -12],
  ['Edderby Colliery Welfare Hall', 5, -12],
  ['Coldwell Staithes Men in Sheds', 2, -9],
  ['Hollinsea Sea Cadets', 1, -6],
];

/** Who asked for a seat at the workshop, by their portal address, in the order they asked. It has ten. */
const seats: readonly (readonly [who: string, learn: string, days: number])[] = [
  ['adam.snaith', 'How to work out a fair share of our rent.', -15],
  ['celia.marsh', 'We have never costed volunteer time before.', -15],
  ['derek.pattinson', 'What funders mean by overheads.', -14],
  ['farah.nolan', 'How much detail to give for equipment.', -13],
  ['gareth.lunn', 'Whether to add anything for prices going up.', -13],
  ['isla.ridley', 'How to show money from another funder.', -12],
  ['joanne.brough', 'Everything. I took over as treasurer last month.', -11],
  ['kofi.mensah', 'How to cost a part-time worker.', -11],
  ['moira.tait', 'What to do about VAT.', -10],
  ['nell.garrity', 'How to set it out so our committee can follow it.', -9],
  ['owen.batey', 'How to budget for a three-year project.', -7],
  ['rosa.delgado', 'Which costs we are not allowed to ask for.', -4],
  ['tomasz.wolny', 'How to cost a hall we already own.', -2],
];
/** Cannot come after all, so there is a seat for staff to give to somebody waiting. */
const GAVE_UP = 'isla.ridley';

const digest = (text: string) => createHash('sha256').update(text).digest();

interface FormRow {
  readonly kind: string;
  readonly title: string;
  readonly description: string;
  readonly respondents: string;
  readonly opensAt: Date | null;
  readonly confirmation: string;
  readonly limit?: number | null;
  readonly waitingList?: boolean;
  readonly closedMessage?: string;
  readonly followUp?: boolean;
}

export async function writeSurvey(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const manager = writer.member('programme_manager');
  const by = { created_by: manager, updated_by: manager };

  const form = (row: FormRow) =>
    insert('forms.form', {
      tenant_id: tenantId,
      kind: row.kind,
      title: row.title,
      description: row.description,
      respondents: row.respondents,
      opens_at: row.opensAt,
      retention_months: 12,
      confirmation_message: row.confirmation,
      response_limit: row.limit ?? null,
      waiting_list: row.waitingList ?? false,
      one_each: row.waitingList ?? false,
      closed_message: row.closedMessage ?? '',
      send_receipt: row.respondents !== 'anonymous',
      follow_up: row.followUp ?? false,
      ...by,
    });

  const publish = async (formId: string, definition: unknown) => {
    const parsed = parseDefinition(definition);
    if (!parsed.success) throw new Error('A demo form is not a valid form.');
    const configId = await insert('app.config_version', {
      tenant_id: tenantId,
      entity_type: 'forms.form',
      entity_id: formId,
      version: 1,
      author_id: manager,
      diff: '{}',
    });
    return insert('forms.form_version', {
      tenant_id: tenantId,
      form_id: formId,
      version: 1,
      status: 'published',
      definition: JSON.stringify(parsed.data),
      published_by: manager,
      config_version_id: configId,
      ...by,
    });
  };

  const people = { manager, officer: staffMember(writer, OFFICER) };

  const stamped = [
    ['forms.response', 'keep_response'],
    ['forms.response_note', 'set_created_at'],
  ] as const;

  /** The responses to a form, on the days they came in, with what staff have done about each. */
  const send = (formId: string, versionId: string, name: string, sent: readonly Sent[]) =>
    backdated(client, stamped, async () => {
      for (const [index, { days, answers, followUp, who, note }] of sent.entries()) {
        const submitted = daysFromNow(days);
        submitted.setUTCHours(8 + ((index * 7) % 12), (index * 23) % 60);
        const retain = new Date(submitted);
        retain.setUTCMonth(retain.getUTCMonth() + 12);
        const member = who === undefined ? null : people[who];
        const responseId = await insert('forms.response', {
          tenant_id: tenantId,
          form_id: formId,
          form_version_id: versionId,
          route: 'anonymous',
          status: 'submitted',
          answers: JSON.stringify(answers),
          submitted_at: submitted,
          retain_until: retain,
          idempotency_key_hash: digest(`${name} key ${String(index)}`),
          request_hash: digest(`${name} request ${String(index)}`),
          proof_hash: digest(`${name} proof ${tenantId} ${String(index)}`),
          ...(followUp !== undefined && {
            follow_up: followUp,
            assigned_to: member,
            followed_up_by: member,
            followed_up_at: new Date(submitted.getTime() + DAY),
          }),
        });
        if (note !== undefined) {
          await insert('forms.response_note', {
            tenant_id: tenantId,
            response_id: responseId,
            body: note,
            author_id: member,
            created_at: new Date(submitted.getTime() + DAY),
          });
        }
      }
    });

  const formId = await form({
    kind: 'feedback',
    title: 'Grantee feedback 2026: how was working with us?',
    description:
      'Our yearly anonymous survey of every grantee. We publish the totals and what we will change.',
    respondents: 'anonymous',
    opensAt: daysFromNow(-63),
    confirmation:
      'Thank you. We read every answer, and we will publish what we change in the spring.',
  });
  const versionId = await publish(formId, feedback);
  await backdated(client, [['forms.response', 'keep_response']], async () => {
    for (const [index, answer] of responses.entries()) {
      const [fund, apply, decision, understand, reporting, help, recommend, better, days] = answer;
      const submitted = daysFromNow(days);
      // People answer at all hours, not when the seed ran.
      submitted.setUTCHours(7 + ((index * 5) % 15), (index * 17) % 60);
      const retain = new Date(submitted);
      retain.setUTCMonth(retain.getUTCMonth() + 12);
      await insert('forms.response', {
        tenant_id: tenantId,
        form_id: formId,
        form_version_id: versionId,
        route: 'anonymous',
        status: 'submitted',
        answers: JSON.stringify({
          f_fund: fund,
          f_apply: String(apply),
          f_decision: String(decision),
          f_understand: String(understand),
          f_reporting: reporting,
          ...(help.length > 0 && { f_help: help }),
          f_recommend: recommend,
          ...(better !== null && { f_better: better }),
        }),
        submitted_at: submitted,
        retain_until: retain,
        idempotency_key_hash: digest(`survey key ${String(index)}`),
        request_hash: digest(`survey request ${String(index)}`),
        proof_hash: digest(`survey proof ${tenantId} ${String(index)}`),
      });
    }
  });

  for (const other of others) {
    const otherId = await form({
      kind: other.kind,
      title: other.title,
      description: other.description,
      respondents: other.respondents,
      opensAt: other.published ? daysFromNow(-20) : null,
      confirmation: 'Thank you. We have your answers.',
      limit: other.limit,
      closedMessage: other.closedMessage,
      followUp: other.followUp,
    });
    if (other.published) {
      await send(otherId, await publish(otherId, other.definition), other.kind, other.sent);
    } else {
      const parsed = parseDefinition(other.definition);
      if (!parsed.success) throw new Error('A demo form is not a valid form.');
      await insert('forms.form_version', {
        tenant_id: tenantId,
        form_id: otherId,
        version: 1,
        status: 'draft',
        definition: JSON.stringify(parsed.data),
        ...by,
      });
    }
  }
  // The workshop: every seat went, three people wait for one, and somebody has given theirs up.
  const workshopId = await form({
    kind: 'registration',
    title: 'Workshop: write your first budget',
    description:
      'An evening with our finance officer for groups who have not applied before. Bring your own figures. Ropewalk Yard, 6pm to 8pm, tea and cake.',
    respondents: 'signed_in',
    opensAt: daysFromNow(-20),
    confirmation: 'Thank you. We will write to you with the details the week before.',
    limit: 10,
    waitingList: true,
    closedMessage:
      'Every seat has gone. Join the waiting list, and we will write if one comes free.',
  });
  const workshopVersion = await publish(workshopId, {
    sections: [
      {
        id: 's_seat',
        title: 'Your seat',
        fields: [
          {
            id: 'f_learn',
            type: 'long_text',
            label: 'What do you most want to learn?',
            required: true,
            classification: 'internal',
            maxWords: 100,
          },
        ],
      },
    ],
  });
  let gaveUp = '';
  await backdated(client, stamped, async () => {
    for (const [index, [who, learn, days]] of seats.entries()) {
      const { rows } = await client.query<{ id: string; membership_id: string }>(
        `SELECT p.id, m.id AS membership_id
           FROM party.person p
           JOIN app.membership m ON m.tenant_id = p.tenant_id AND m.user_id = p.user_id
          WHERE p.tenant_id = $1 AND p.email = $2`,
        [tenantId, `${who}@applicants.${writer.tenant.slug}.example`],
      );
      const person = rows[0];
      if (person === undefined) throw new Error(`The demo has no applicant called ${who}.`);
      const submitted = daysFromNow(days);
      submitted.setUTCHours(9 + index, (index * 19) % 60);
      const retain = new Date(submitted);
      retain.setUTCMonth(retain.getUTCMonth() + 12);
      const responseId = await insert('forms.response', {
        tenant_id: tenantId,
        form_id: workshopId,
        form_version_id: workshopVersion,
        route: 'signed_in',
        respondent_person_id: person.id,
        status: 'submitted',
        answers: JSON.stringify({ f_learn: learn }),
        submitted_at: submitted,
        retain_until: retain,
        created_by: person.membership_id,
        updated_by: person.membership_id,
      });
      if (who === GAVE_UP) gaveUp = responseId;
    }
    await client.query(
      "UPDATE forms.response SET place = 'given_up' WHERE tenant_id = $1 AND id = $2",
      [tenantId, gaveUp],
    );
  });

  // The monthly count: its answers wait on the responses page to be recorded in Impact.
  const { rows: found } = await client.query<{
    id: string;
    framework_id: string;
    framework: string;
    name: string;
    unit: MeasureUnit;
    unit_label: string;
  }>(
    `SELECT i.id, i.framework_id, f.name AS framework, i.name, i.unit, i.unit_label
       FROM impact.indicator i JOIN impact.framework f ON f.id = i.framework_id
      WHERE i.tenant_id = $1 AND i.name = 'Sessions that bring different groups together'`,
    [tenantId],
  );
  const sessions = found[0];
  if (sessions === undefined) throw new Error('The demo funder has no indicator for sessions.');
  const countId = await form({
    kind: 'survey',
    title: 'Monthly count: sessions in your neighbourhood',
    description:
      'Two questions for every group we fund, so we can say how often neighbours met this month.',
    respondents: 'anonymous',
    opensAt: daysFromNow(-20),
    confirmation: 'Thank you. That is all we need until next month.',
  });
  const countVersion = await publish(countId, {
    sections: [
      {
        id: 's_count',
        title: 'This month',
        fields: [
          {
            id: 'f_group',
            type: 'short_text',
            label: 'Which group are you answering for?',
            required: true,
            classification: 'internal',
          },
          {
            ...questionFromIndicator(
              {
                frameworkId: sessions.framework_id,
                framework: sessions.framework,
                indicatorId: sessions.id,
                name: sessions.name,
                unit: sessions.unit,
                unitLabel: sessions.unit_label,
                currency: null,
              },
              'f_sessions',
            ),
            label: 'How many of your sessions brought different groups together?',
            required: true,
          },
        ],
      },
    ],
  });
  await send(
    countId,
    countVersion,
    'count',
    counted.map(([group, count, days]) => ({
      days,
      answers: { f_group: group, f_sessions: count },
    })),
  );
}
