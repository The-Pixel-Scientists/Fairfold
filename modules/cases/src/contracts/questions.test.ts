// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A form sent empty says, beside each question, what to do about it in that
// question's own words. A schema's own check alone would be put in general
// ones, such as "This value is not in the expected format."

import { fieldForIssue, messageForIssue } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';

import {
  appointmentInputSchema,
  assessmentStartInputSchema,
  caseCloseInputSchema,
  caseInputSchema,
  copyDecisionInputSchema,
  eraseInputSchema,
  flagInputSchema,
  noteInputSchema,
  restrictionInputSchema,
} from './index.ts';

function said(schema: z.ZodType, value: unknown): Record<string, string> {
  const result = schema.safeParse(value);
  if (result.success) return {};
  return Object.fromEntries(
    result.error.issues.map((issue) => [fieldForIssue('body', issue), messageForIssue(issue)]),
  );
}

describe('a form sent empty', () => {
  it('says what a new referral needs', () => {
    const blank = {
      clientId: '3f0a4c1e-6b8d-4b57-9d0a-1c2d3e4f5061',
      client: null,
      serviceId: '',
      referredOn: '',
      priority: '',
      source: '',
      reason: '',
      referrer: '',
      referrerContact: '',
      formResponseId: null,
    };
    expect(said(caseInputSchema, blank)).toEqual({
      'body.serviceId': 'Choose a service.',
      'body.referredOn': 'Enter the date of the referral.',
      'body.priority': 'Choose a priority.',
      'body.source': 'Choose where the referral came from.',
      'body.reason': 'Say what help is wanted.',
    });
  });

  it.each<[string, z.ZodType, object, string[]]>([
    [
      'a note',
      noteInputSchema,
      {
        kind: '',
        happenedAt: '',
        minutes: 0,
        body: '',
        withClient: true,
        namesOthers: false,
        correctsId: null,
      },
      [
        'Choose what kind of contact it was.',
        'Enter when it happened.',
        'Enter a whole number of minutes from 1 to 1,440.',
        'Write a note.',
      ],
    ],
    [
      'an appointment',
      appointmentInputSchema,
      { kind: '', startsAt: '', minutes: 60, place: '', memberId: '', note: '', state: 'booked' },
      [
        'Choose what kind of appointment it is.',
        'Enter when it starts.',
        'Choose which member of the team.',
      ],
    ],
    [
      'a concern',
      flagInputSchema,
      { kind: '', level: '', detail: '', reviewOn: null },
      [
        'Choose what kind of concern it is.',
        'Choose how serious it is.',
        'Say what the concern is and what to do about it.',
      ],
    ],
    [
      'closing',
      caseCloseInputSchema,
      { on: '', reason: '', summary: '', outcomes: [] },
      ['Enter the date it ended.', 'Choose a reason.', 'Write a short summary of how it ended.'],
    ],
    [
      'a restriction',
      restrictionInputSchema,
      { restricted: true, reason: '' },
      ['Choose a reason.'],
    ],
    [
      'a copy withheld',
      copyDecisionInputSchema,
      { release: false, exemption: '' },
      ['Choose why a copy is being withheld.'],
    ],
    [
      'an erasure',
      eraseInputSchema,
      { confirm: false },
      ['Tick the box to confirm that you want to erase this.'],
    ],
  ])('says what %s needs', (_, schema, value, messages) => {
    expect(Object.values(said(schema, value))).toEqual(messages);
  });

  it('asks which assessment and on what day', () => {
    const answers = Object.values(said(assessmentStartInputSchema, { formId: '', doneOn: '' }));
    expect(answers).toHaveLength(2);
    expect(answers.join(' ')).not.toMatch(/not valid|expected format|valid date/);
  });
});
