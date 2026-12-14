// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's standalone forms (ADR 0051), one of each kind. The one
// with answers is the yearly grantee feedback survey: anonymous, so grantees
// say what they think of the funder, and open since the autumn. The others
// show what else a funder runs through Forms: a briefing registration, an
// enquiry form, an expression of interest and a partner consultation. Nobody
// is named in any answer. Every time is counted from the day the seed runs;
// the response table stamps its own times on insert, so the seed turns that
// trigger off for its own transaction, as desk.ts does.

import { createHash } from 'node:crypto';

import { parseDefinition } from '@pixel-scientists/domain/forms';

import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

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

/** The other kinds, each with a definition and whether it is published. */
const others = [
  {
    kind: 'registration',
    title: 'Applicant briefing: register for a place',
    description:
      'An online briefing before each round opens: what we fund, how to apply and questions answered.',
    respondents: 'both',
    published: true,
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

const digest = (text: string) => createHash('sha256').update(text).digest();

interface FormRow {
  readonly kind: string;
  readonly title: string;
  readonly description: string;
  readonly respondents: string;
  readonly opensAt: Date | null;
  readonly confirmation: string;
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
    });
    if (other.published) {
      await publish(otherId, other.definition);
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
}
