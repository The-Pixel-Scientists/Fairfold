// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's standalone form (ADR 0051): a short, anonymous survey
// about getting online, open since the autumn, that shaped the Digital
// Inclusion Fund, with responses from residents of the six places. Nobody
// is named in it. Every time is counted from the day the seed runs; the
// response table stamps its own times on insert, so the seed turns that
// trigger off for its own transaction, as desk.ts does.

import { createHash } from 'node:crypto';

import { parseDefinition } from '@pixel-scientists/domain/forms';

import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY);

const options = (pairs: readonly (readonly [string, string])[]) =>
  pairs.map(([value, label]) => ({ value, label }));

const definition = {
  sections: [
    {
      id: 's_online',
      title: 'Getting online where you live',
      fields: [
        {
          id: 'f_intro',
          type: 'content',
          body: 'Five questions, about two minutes. We do not ask your name, and we only publish totals.',
        },
        {
          id: 'f_place',
          type: 'dropdown',
          label: 'Where do you live?',
          required: true,
          classification: 'internal',
          options: options([
            ['hollinsea', 'Hollinsea'],
            ['brantmoor', 'Brantmoor'],
            ['coldwell', 'Coldwell Staithes'],
            ['lowfellgate', 'Low Fellgate'],
            ['kettlewick', 'Kettlewick'],
            ['edderby', 'Edderby Colliery'],
          ]),
        },
        {
          id: 'f_ease',
          type: 'single_choice',
          label:
            'How easy is it for you to do things online, like booking a doctor or paying a bill?',
          required: true,
          classification: 'internal',
          options: options([
            ['easy', 'Easy'],
            ['help', 'I can with some help'],
            ['hard', 'Hard'],
            ['cannot', 'I cannot do it at all'],
          ]),
        },
        {
          id: 'f_help',
          type: 'multiple_choice',
          label: 'What would help most?',
          hint: 'Choose up to three.',
          required: true,
          classification: 'internal',
          maxSelections: 3,
          options: options([
            ['device', 'A device of my own'],
            ['data', 'Cheaper data or broadband'],
            ['lessons', 'Someone to show me how'],
            ['scams', 'Knowing how to stay safe'],
            ['nearby', 'Help nearer home'],
            ['language', 'Help in my own language'],
          ]),
        },
        {
          id: 'f_volunteer',
          type: 'yes_no',
          label: 'Would you help a neighbour get online, if we trained you?',
          classification: 'internal',
        },
        {
          id: 'f_comments',
          type: 'long_text',
          label: 'Anything else you want to tell us?',
          classification: 'internal',
          maxWords: 200,
        },
      ],
    },
  ],
};

/** Each response: place, ease, what would help, would volunteer, comment, days from seeding. */
const responses: readonly (readonly [
  string,
  string,
  readonly string[],
  boolean | null,
  string | null,
  number,
])[] = [
  [
    'kettlewick',
    'hard',
    ['lessons', 'nearby'],
    false,
    'The bus to Hollinsea takes an hour. Help in the library would be ideal.',
    -98,
  ],
  ['edderby', 'cannot', ['device', 'data', 'lessons'], null, null, -97],
  ['hollinsea', 'easy', ['scams'], true, 'Happy to help at the library on Saturdays.', -95],
  [
    'brantmoor',
    'help',
    ['device', 'lessons'],
    false,
    'My grandson does it for me but he has moved away.',
    -94,
  ],
  ['lowfellgate', 'hard', ['data', 'device'], true, null, -92],
  ['hollinsea', 'hard', ['language', 'lessons'], false, 'Classes in Arabic please.', -90],
  ['coldwell', 'help', ['nearby', 'scams'], true, null, -88],
  [
    'kettlewick',
    'cannot',
    ['lessons', 'nearby', 'scams'],
    false,
    'I lost £300 to a text last year.',
    -87,
  ],
  ['edderby', 'hard', ['device', 'data'], true, 'The welfare hall has no wifi.', -85],
  ['brantmoor', 'easy', ['data'], true, null, -84],
  ['lowfellgate', 'help', ['device', 'lessons'], null, 'My kids do homework on my phone.', -82],
  ['hollinsea', 'help', ['scams', 'lessons'], false, null, -80],
  ['coldwell', 'hard', ['nearby', 'lessons'], false, 'Anything in the village, not the town.', -79],
  ['edderby', 'help', ['lessons'], true, null, -77],
  ['kettlewick', 'help', ['scams'], true, null, -75],
  ['brantmoor', 'hard', ['device', 'data', 'lessons'], false, null, -74],
  ['hollinsea', 'easy', ['language'], true, 'I speak Kurdish and could help other women.', -72],
  ['lowfellgate', 'cannot', ['device', 'lessons', 'nearby'], false, null, -70],
];

const digest = (text: string) => createHash('sha256').update(text).digest();

export async function writeSurvey(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const manager = writer.member('programme_manager');
  const parsed = parseDefinition(definition);
  if (!parsed.success) throw new Error('The demo survey is not a valid form.');
  const formId = await insert('forms.form', {
    tenant_id: tenantId,
    title: 'Getting online in Hollinsea: residents’ survey',
    description:
      'A short survey we ran before opening the Digital Inclusion Fund, to hear what stops people getting online.',
    respondents: 'anonymous',
    opens_at: daysFromNow(-100),
    retention_months: 12,
    confirmation_message: 'Thank you. We read every answer.',
    created_by: manager,
    updated_by: manager,
  });
  const configId = await insert('app.config_version', {
    tenant_id: tenantId,
    entity_type: 'forms.form',
    entity_id: formId,
    version: 1,
    author_id: manager,
    diff: '{}',
  });
  const versionId = await insert('forms.form_version', {
    tenant_id: tenantId,
    form_id: formId,
    version: 1,
    status: 'published',
    definition: JSON.stringify(parsed.data),
    published_by: manager,
    config_version_id: configId,
    created_by: manager,
    updated_by: manager,
  });
  await backdated(client, [['forms.response', 'keep_response']], async () => {
    for (const [index, [place, ease, help, volunteer, comment, days]] of responses.entries()) {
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
          f_place: place,
          f_ease: ease,
          f_help: help,
          ...(volunteer !== null && { f_volunteer: volunteer }),
          ...(comment !== null && { f_comments: comment }),
        }),
        submitted_at: submitted,
        retain_until: retain,
        idempotency_key_hash: digest(`survey key ${String(index)}`),
        request_hash: digest(`survey request ${String(index)}`),
        proof_hash: digest(`survey proof ${tenantId} ${String(index)}`),
      });
    }
  });
}
