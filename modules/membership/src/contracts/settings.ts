// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How an organisation runs its membership, saved as one document: its rules
// for the membership year, paying, reminding and the directory, its grades
// with their prices, and its own lists. Everything here is the
// organisation's to name and change. The code never reads a grade's name.

import { idSchema } from '@pixel-scientists/domain';
import { LANGUAGE } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { membershipMessages, says } from './messages.ts';
import {
  amountMinorSchema,
  choice,
  line,
  optionalLine,
  paragraphs,
  timestampSchema,
} from './schemas.ts';

/** Whether each member renews a term after they joined, or everyone on one date. */
export const yearKinds = ['joined', 'fixed'] as const;

/** Who may join a grade. */
export const gradeKinds = ['person', 'organisation', 'either'] as const;

export type GradeKind = (typeof gradeKinds)[number];

/** Who may look through the members who chose to be found. */
export const directoryKinds = ['off', 'members', 'anyone'] as const;

export type DirectoryKind = (typeof directoryKinds)[number];

export const listNames = [
  'leaving_reason',
  'payment_method',
  'write_off_reason',
  'activity_kind',
  'interest',
] as const;

export type ListName = (typeof listNames)[number];

export const MAX_GRADES = 30;
export const MAX_LIST_ITEMS = 150;
export const MAX_REMINDERS = 5;
export const MAX_KEEP_YEARS = 50;

/** Null for one being added; an id the organisation already has keeps its history. */
const ownId = idSchema.nullable();

const whole = (min: number, max: number, message: Parameters<typeof says>[0]) =>
  z.int(says(message)).min(min, says(message)).max(max, says(message));

const monthOfYear = whole(1, 12, membershipMessages.month);

/** Days, each once, in order. */
const reminderDays = (min: number, max: number, message: Parameters<typeof says>[0]) =>
  z
    .array(whole(min, max, message))
    .max(MAX_REMINDERS, says(membershipMessages.reminders))
    .refine((days) => new Set(days).size === days.length, says(membershipMessages.reminders));

export const rulesSchema = z.strictObject({
  /** What anyone reads above the grades on the portal. */
  intro: paragraphs(2000),
  /** How to pay, beside what a member owes. */
  payWords: paragraphs(1000),
  yearKind: choice(yearKinds, membershipMessages.yearKind),
  /** The month everyone's year starts in, when they share one. */
  yearMonth: monthOfYear,
  /** With one year for all, whether someone joining part way through pays for the months left. */
  partYear: z.boolean(),
  /** Whether a new member's first term waits until they have paid. */
  startsWhenPaid: z.boolean(),
  payDays: whole(0, 180, membershipMessages.payDays),
  /** How long before a term ends the next is asked for. */
  renewDays: whole(0, 180, membershipMessages.renewDays),
  remindBefore: reminderDays(0, 180, membershipMessages.remindBefore),
  remindAfter: reminderDays(1, 365, membershipMessages.remindAfter),
  /** How long after a term ends someone keeps what members get. */
  graceDays: whole(0, 365, membershipMessages.graceDays),
  needsApproval: z.boolean(),
  numberPrefix: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9/-]{0,10}$/, says(membershipMessages.numberPrefix)),
  nextNumber: whole(1, 99_999_999, membershipMessages.nextNumber),
  emailsMembers: z.boolean(),
  directory: choice(directoryKinds, membershipMessages.directory),
  /** Whether members plan and log their professional development here, and what it is counted in. */
  development: z.boolean(),
  developmentUnit: optionalLine(20),
  developmentMonth: monthOfYear,
  /** Years what a former member wrote is kept, or null until they are erased. */
  keepYears: whole(1, MAX_KEEP_YEARS, membershipMessages.keepYears).nullable(),
  /** Whether a member with a term running can download a certificate. */
  certificates: z.boolean(),
  /** What it says under their name, and who it is from. */
  certificateWords: optionalLine(300),
  certificateSigner: optionalLine(120),
});

export type Rules = z.infer<typeof rulesSchema>;

/** Hours or points, to a hundredth. */
export const developmentAmountSchema = z
  .number(says(membershipMessages.amount))
  .gt(0, says(membershipMessages.amount))
  .max(9999, says(membershipMessages.amount))
  .refine(
    (value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6,
    says(membershipMessages.amount),
  );

const gradeShape = {
  name: line(80, membershipMessages.gradeName),
  who: choice(gradeKinds, membershipMessages.gradeWho),
  summary: optionalLine(300),
  criteria: paragraphs(4000),
  /** The letters a member may use after their name. */
  postNominals: optionalLine(20),
  priceMinor: amountMinorSchema,
  joiningMinor: amountMinorSchema,
  /** The length of a term, or null for life. */
  months: whole(1, 60, membershipMessages.months).nullable(),
  /** Whether people apply for it on the portal. */
  open: z.boolean(),
  formId: idSchema.nullable(),
  /** What a member logs in a development year, or null for no target. */
  developmentTarget: developmentAmountSchema.nullable(),
};

export const gradeInputSchema = z.strictObject({ id: ownId, ...gradeShape });

export type GradeInput = z.infer<typeof gradeInputSchema>;

export const listItemInputSchema = z.strictObject({
  id: ownId,
  list: choice(listNames, membershipMessages.list),
  name: line(100, membershipMessages.itemName),
});

export type ListItemInput = z.infer<typeof listItemInputSchema>;

/** The first repeated name in a list, by its place, comparing as people read names. */
function repeated(names: readonly string[]): number {
  const seen = new Set<string>();
  return names.findIndex((name) => {
    const key = name.toLocaleLowerCase(LANGUAGE);
    if (seen.has(key)) return true;
    seen.add(key);
    return false;
  });
}

/** The whole document. Whatever is left out of a list is taken out of use, and its history kept. */
export const settingsInputSchema = z
  .strictObject({
    rules: rulesSchema,
    grades: z
      .array(gradeInputSchema)
      .min(1, says(membershipMessages.gradesNeeded))
      .max(MAX_GRADES, says(membershipMessages.gradesNeeded)),
    lists: z.array(listItemInputSchema).max(MAX_LIST_ITEMS),
  })
  .superRefine((input, ctx) => {
    const once = (path: string, places: readonly { index: number; name: string }[]) => {
      const place = places[repeated(places.map(({ name }) => name))];
      if (place === undefined) return;
      ctx.addIssue({
        code: 'custom',
        path: [path, place.index, 'name'],
        message: membershipMessages.nameOnce,
        params: says(membershipMessages.nameOnce).params,
      });
    };
    once(
      'grades',
      input.grades.map(({ name }, index) => ({ index, name })),
    );
    for (const list of listNames) {
      once(
        'lists',
        input.lists.flatMap((item, index) =>
          item.list === list ? [{ index, name: item.name }] : [],
        ),
      );
    }
  });

export type SettingsInput = z.infer<typeof settingsInputSchema>;

export const gradeSchema = z.object({
  ...gradeInputSchema.shape,
  id: idSchema,
  who: z.enum(gradeKinds),
  /** How many people and organisations hold it now, for a warning before it is taken out of use. */
  members: z.int(),
});

export type Grade = z.infer<typeof gradeSchema>;

export const listItemSchema = z.object({
  id: idSchema,
  list: z.enum(listNames),
  name: z.string(),
});

export type ListItem = z.infer<typeof listItemSchema>;

export const settingsSchema = z.object({
  /** When they were last saved, or null where nobody has saved any. */
  updatedAt: timestampSchema.nullable(),
  /** False until someone sets membership up; the rest then shows what Fairfold suggests. */
  setUp: z.boolean(),
  /** The organisation's own currency, which prices are in. */
  currency: z.string(),
  rules: rulesSchema,
  grades: z.array(gradeSchema),
  lists: z.array(listItemSchema),
  /** The published forms a grade can ask people to answer when they apply. */
  forms: z.array(z.object({ id: idSchema, name: z.string() })),
});

export type Settings = z.infer<typeof settingsSchema>;

export const keepingQuerySchema = z.strictObject({
  years: z.coerce.number().int().min(1).max(MAX_KEEP_YEARS),
});

/** Whose writing would be cleared if it were kept for so many years. */
export const keepingSchema = z.object({
  /** Everyone who stopped longer ago than that and has not been cleared. */
  members: z.int().min(0),
  /** How many of them owe something or have an application open, and wait until they do not. */
  unsettled: z.int().min(0),
});

export type Keeping = z.infer<typeof keepingSchema>;

const items = (list: ListName, ...names: string[]): ListItemInput[] =>
  names.map((name) => ({ id: null, list, name }));

const grade = (name: string, change: Partial<GradeInput>): GradeInput => ({
  id: null,
  name,
  who: 'person',
  summary: '',
  criteria: '',
  postNominals: '',
  priceMinor: 0,
  joiningMinor: 0,
  months: 12,
  open: false,
  formId: null,
  developmentTarget: null,
  ...change,
});

/** What a new organisation starts from, until it changes them. None is special to the code, and none is open to apply for until someone sets its price. */
export const suggestedSettings: SettingsInput = {
  rules: {
    intro: '',
    payWords: '',
    yearKind: 'joined',
    yearMonth: 1,
    partYear: false,
    startsWhenPaid: false,
    payDays: 30,
    renewDays: 45,
    remindBefore: [14],
    remindAfter: [7, 21],
    graceDays: 30,
    needsApproval: false,
    numberPrefix: '',
    nextNumber: 1001,
    emailsMembers: true,
    directory: 'members',
    development: true,
    developmentUnit: 'hours',
    developmentMonth: 1,
    keepYears: null,
    certificates: false,
    certificateWords: '',
    certificateSigner: '',
  },
  grades: [
    grade('Member', { summary: 'For anyone who works in or cares about what we do.' }),
    grade('Student member', { summary: 'For anyone in full-time study.' }),
    grade('Organisation', {
      who: 'organisation',
      summary: 'For organisations of any size.',
    }),
    grade('Honorary member', { summary: 'By invitation, for life.', months: null }),
  ],
  lists: [
    ...items(
      'leaving_reason',
      'Cost',
      'Changed job or retired',
      'Not getting enough from it',
      'Joined another body',
      'Closed or merged',
      'Died',
      'Another reason',
    ),
    ...items('payment_method', 'Bank transfer', 'Standing order', 'Cheque', 'Cash', 'Card machine'),
    ...items(
      'write_off_reason',
      'Hardship',
      'Goodwill',
      'Asked for by mistake',
      'Not worth chasing',
    ),
    ...items(
      'activity_kind',
      'Course or training',
      'Conference or event',
      'Reading and research',
      'Learning at work',
      'Mentoring or teaching',
      'Volunteering',
    ),
    ...items('interest', 'Mentoring', 'Speaking', 'Research', 'Policy'),
  ],
};
