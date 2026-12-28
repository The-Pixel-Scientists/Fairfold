// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words of each kind of reminder email. A funder writes its own for each
// round, from these defaults, in the round's reminder settings; saving new
// words keeps the old ones as an earlier version of the programme's template
// for that kind (ADR 0020), so a sent reminder can always name the version
// it used. A reminder names only what its recipient already has (rule 9):
// never an answer, a score or anyone else's details. A template naming any
// field not listed for its kind, or with a stray `{{` or `}}`, is refused.

import { z } from 'zod';

import { mergeFieldsIn } from '../programme/templates.ts';
import { programmeMessages, says as programmeSays } from '../programme/messages.ts';
import { line, paragraphs } from '../programme/text.ts';
import type { ReminderKind } from './lists.ts';

/** Each field a reminder may use, with the words the console shows for it. */
export const reminderMergeFields = {
  given_name: 'First name of the person it goes to',
  organisation_name: 'Organisation name',
  programme_title: 'Programme title',
  round_title: 'Round title',
  portal_link: 'Link to the applicant portal',
  closing_time: "When the application closes, in the round's time zone",
  report_title: 'Progress report title',
  due_date: 'When the progress report is or was due',
  console_link: 'Link to it in the console',
  days_late: 'How late the progress report is, like 28 days',
} as const;

export type ReminderMergeField = keyof typeof reminderMergeFields;

/** The fields each kind of reminder may use. */
export const reminderMergeFieldsFor = {
  draft_closing: [
    'given_name',
    'organisation_name',
    'programme_title',
    'round_title',
    'portal_link',
    'closing_time',
  ],
  review_overdue: ['given_name', 'programme_title', 'round_title', 'console_link'],
  report_open: [
    'given_name',
    'organisation_name',
    'programme_title',
    'round_title',
    'report_title',
    'due_date',
    'portal_link',
  ],
  report_overdue: [
    'given_name',
    'organisation_name',
    'programme_title',
    'round_title',
    'report_title',
    'due_date',
    'portal_link',
  ],
  report_escalated: [
    'given_name',
    'organisation_name',
    'programme_title',
    'round_title',
    'report_title',
    'due_date',
    'days_late',
    'console_link',
  ],
} as const satisfies Record<ReminderKind, readonly ReminderMergeField[]>;

/** The words a round's reminders start from, before a funder writes its own. */
export const defaultReminderEmails = {
  draft_closing: {
    subject: '{{programme_title}}: your application closes soon',
    body: [
      'Dear {{given_name}},',
      '',
      'Your application to {{programme_title}} ({{round_title}}) for {{organisation_name}} has not been submitted yet. The round closes at {{closing_time}}.',
      '',
      'Sign in to finish and submit it:',
      '{{portal_link}}',
    ].join('\n'),
  },
  review_overdue: {
    subject: '{{programme_title}}: a review is waiting for you',
    body: [
      'Dear {{given_name}},',
      '',
      'A review you were given for {{programme_title}} ({{round_title}}) is now overdue. Please finish it, or tell the programme team if you cannot.',
      '',
      'Open the review:',
      '{{console_link}}',
    ].join('\n'),
  },
  report_open: {
    subject: '{{programme_title}}: your progress report is ready to write',
    body: [
      'Dear {{given_name}},',
      '',
      "Your progress report, {{report_title}}, for {{organisation_name}}'s grant from {{programme_title}} ({{round_title}}) is now open. It is due on {{due_date}}.",
      '',
      'Sign in to write it. It saves as you go, so you can come back to it before you send it:',
      '{{portal_link}}',
    ].join('\n'),
  },
  report_overdue: {
    subject: '{{programme_title}}: your progress report is overdue',
    body: [
      'Dear {{given_name}},',
      '',
      "Your progress report, {{report_title}}, for {{organisation_name}}'s grant from {{programme_title}} ({{round_title}}) was due on {{due_date}}, and we have not received it yet.",
      '',
      'Sign in to write and send it from Progress reports on your application:',
      '{{portal_link}}',
    ].join('\n'),
  },
  report_escalated: {
    subject: 'Progress report escalated: {{organisation_name}}, {{report_title}}',
    body: [
      'Dear {{given_name}},',
      '',
      'The progress report {{report_title}} from {{organisation_name}}, for {{programme_title}} ({{round_title}}), was due on {{due_date}}. It is now {{days_late}} late, and it has reached the point where your organisation asks staff to step in.',
      '',
      'Open the report to decide what happens next:',
      '{{console_link}}',
    ].join('\n'),
  },
} as const satisfies Record<ReminderKind, { subject: string; body: string }>;

/** Whether a text uses only the fields `kind` may use. */
export function usesOnlyReminderFields(kind: ReminderKind, text: string): boolean {
  const allowed: readonly string[] = reminderMergeFieldsFor[kind];
  return mergeFieldsIn(text)?.every((name) => allowed.includes(name)) ?? false;
}

/** A reminder's words as staff write them for `kind`. */
export function reminderEmailInput(kind: ReminderKind) {
  const fields = (text: string) => usesOnlyReminderFields(kind, text);
  return z.strictObject({
    subject: line(150, programmeMessages.subject).refine(
      fields,
      programmeSays(programmeMessages.mergeFields),
    ),
    body: paragraphs(5000)
      .refine((value) => value !== '', { ...programmeSays(programmeMessages.body), abort: true })
      .refine(fields, programmeSays(programmeMessages.mergeFields)),
  });
}

/** A reminder's words, as a round's setting answers them. */
export const reminderEmailSchema = z.object({ subject: z.string(), body: z.string() });

export type ReminderEmail = z.infer<typeof reminderEmailSchema>;
