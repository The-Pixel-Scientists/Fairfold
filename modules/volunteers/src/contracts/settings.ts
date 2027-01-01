// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How an organisation runs volunteering, saved as one document: its words to
// volunteers, its rules for hours and shifts, its stages from first contact
// to leaving, what it asks people for, and its own lists. Everything here is
// the organisation's to name and change. The code reads a stage's kind and
// what its gate does, never its name.

import { idSchema } from '@pixel-scientists/domain';
import { LANGUAGE } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { says, volunteersMessages } from './messages.ts';
import {
  amountMinorSchema,
  choice,
  line,
  optionalLine,
  paragraphs,
  timestampSchema,
} from './schemas.ts';

/** What a stage means to the code: the four things that can be true of someone in a role. */
export const stageKinds = ['applying', 'active', 'paused', 'ended'] as const;

export type StageKind = (typeof stageKinds)[number];

/** What moving someone into a stage does when something the role asks for is missing. */
export const stageGates = ['none', 'warn', 'block'] as const;

export type StageGate = (typeof stageGates)[number];

export const requirementKinds = ['check', 'training', 'reference', 'agreement'] as const;

export type RequirementKind = (typeof requirementKinds)[number];

export const listNames = ['expense_kind', 'leaving_reason', 'thanks_kind'] as const;

export type ListName = (typeof listNames)[number];

export const MAX_STAGES = 20;
export const MAX_REQUIREMENTS = 40;
export const MAX_LIST_ITEMS = 100;
export const MAX_LEVELS = 10;
export const MAX_KEEP_YEARS = 50;

/** Null for one being added; an id the organisation already has keeps its history. */
const ownId = idSchema.nullable();

export const stageInputSchema = z.strictObject({
  id: ownId,
  name: line(60, volunteersMessages.stageName),
  kind: choice(stageKinds, volunteersMessages.stageKind),
  gate: choice(stageGates, volunteersMessages.gate),
  /** What a volunteer at this stage reads on the portal. Empty shows the stage's name. */
  portalWords: optionalLine(200),
});

export type StageInput = z.infer<typeof stageInputSchema>;

export const requirementInputSchema = z.strictObject({
  id: ownId,
  name: line(100, volunteersMessages.requirementName),
  kind: choice(requirementKinds, volunteersMessages.requirementKind),
  /** What a member should look for, and what a volunteer should bring. */
  guidance: paragraphs(1000),
  /** The levels to choose between, such as Basic and Enhanced. Empty where it has none. */
  levels: z.array(line(60, volunteersMessages.level)).max(MAX_LEVELS),
  quantity: z
    .int(says(volunteersMessages.quantity))
    .min(1, says(volunteersMessages.quantity))
    .max(5, says(volunteersMessages.quantity)),
  validMonths: z
    .int(says(volunteersMessages.validMonths))
    .min(1, says(volunteersMessages.validMonths))
    .max(240, says(volunteersMessages.validMonths))
    .nullable(),
});

export type RequirementInput = z.infer<typeof requirementInputSchema>;

export const listItemInputSchema = z
  .strictObject({
    id: ownId,
    list: choice(listNames, volunteersMessages.list),
    name: line(60, volunteersMessages.itemName),
    /** For an expense kind paid at a rate: what one of it is, such as mile, and its rate. */
    unit: optionalLine(20),
    rateMinor: amountMinorSchema.min(1, says(volunteersMessages.amount)).nullable(),
  })
  .refine((item) => (item.unit === '') === (item.rateMinor === null), {
    ...says(volunteersMessages.rate),
    path: ['rateMinor'],
  })
  .refine((item) => item.rateMinor === null || item.list === 'expense_kind', {
    ...says(volunteersMessages.rate),
    path: ['rateMinor'],
  });

export type ListItemInput = z.infer<typeof listItemInputSchema>;

export const rulesSchema = z.strictObject({
  /** What anyone reads above the open roles on the portal. */
  intro: paragraphs(2000),
  hoursNeedConfirming: z.boolean(),
  /** Whether only whoever looks after a role confirms its hours, where somebody does. */
  leadConfirmsHours: z.boolean(),
  /** Whether staff may add themselves to a role and move their own applications on. An administrator's to say. */
  ownMoves: z.boolean(),
  cancelNoticeHours: z
    .int(says(volunteersMessages.noticeHours))
    .min(0, says(volunteersMessages.noticeHours))
    .max(336, says(volunteersMessages.noticeHours)),
  remindDays: z
    .int(says(volunteersMessages.remindDays))
    .min(1, says(volunteersMessages.remindDays))
    .max(180, says(volunteersMessages.remindDays)),
  takesExpenses: z.boolean(),
  /** Whether volunteers are emailed about their shifts, applications and claims. */
  emailsVolunteers: z.boolean(),
  /** Years a record is kept after someone stops, or null until they are erased. */
  keepYears: z
    .int(says(volunteersMessages.keepYears))
    .min(1, says(volunteersMessages.keepYears))
    .max(MAX_KEEP_YEARS, says(volunteersMessages.keepYears))
    .nullable(),
});

export type Rules = z.infer<typeof rulesSchema>;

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
    stages: z.array(stageInputSchema).min(1).max(MAX_STAGES),
    requirements: z.array(requirementInputSchema).max(MAX_REQUIREMENTS),
    lists: z.array(listItemInputSchema).max(MAX_LIST_ITEMS),
  })
  .superRefine((input, ctx) => {
    for (const kind of ['applying', 'active', 'ended'] as const) {
      if (!input.stages.some((stage) => stage.kind === kind)) {
        ctx.addIssue({
          code: 'custom',
          path: ['stages'],
          message: volunteersMessages.oneActive,
          params: says(volunteersMessages.oneActive).params,
        });
        break;
      }
    }
    const once = (path: string, names: readonly string[], place = (index: number) => index) => {
      const index = repeated(names);
      if (index === -1) return;
      ctx.addIssue({
        code: 'custom',
        path: [path, place(index), 'name'],
        message: volunteersMessages.nameOnce,
        params: says(volunteersMessages.nameOnce).params,
      });
    };
    once(
      'stages',
      input.stages.map(({ name }) => name),
    );
    once(
      'requirements',
      input.requirements.map(({ name }) => name),
    );
    for (const list of listNames) {
      const own = input.lists.flatMap((item, index) =>
        item.list === list ? [{ item, index }] : [],
      );
      once(
        'lists',
        own.map(({ item }) => item.name),
        (index) => own[index]?.index ?? 0,
      );
    }
  });

export type SettingsInput = z.infer<typeof settingsInputSchema>;

export const stageSchema = z.object({
  id: idSchema,
  name: z.string(),
  kind: z.enum(stageKinds),
  gate: z.enum(stageGates),
  portalWords: z.string(),
  /** How many people are at it now, for a warning before it is taken out of use. */
  people: z.int(),
});

export type Stage = z.infer<typeof stageSchema>;

export const requirementSchema = z.object({
  id: idSchema,
  name: z.string(),
  kind: z.enum(requirementKinds),
  guidance: z.string(),
  levels: z.array(z.string()),
  quantity: z.int(),
  validMonths: z.int().nullable(),
  /** How many roles ask for it. */
  roles: z.int(),
});

export type Requirement = z.infer<typeof requirementSchema>;

export const listItemSchema = z.object({
  id: idSchema,
  list: z.enum(listNames),
  name: z.string(),
  unit: z.string(),
  rateMinor: amountMinorSchema.nullable(),
});

export type ListItem = z.infer<typeof listItemSchema>;

export const settingsSchema = z.object({
  /** When they were last saved, or null where nobody has saved any. */
  updatedAt: timestampSchema.nullable(),
  /** False until someone sets volunteering up; the rest then shows what Fairfold suggests. */
  setUp: z.boolean(),
  /** The organisation's own currency, which rates and claims are in. */
  currency: z.string(),
  rules: rulesSchema,
  stages: z.array(stageSchema),
  requirements: z.array(requirementSchema),
  lists: z.array(listItemSchema),
});

export type Settings = z.infer<typeof settingsSchema>;

export const keepingQuerySchema = z.strictObject({
  years: z.coerce.number().int().min(1).max(MAX_KEEP_YEARS),
});

/** Whose records would be cleared if they were kept for so many years. */
export const keepingSchema = z.object({
  /** Everyone who stopped longer ago than that. */
  people: z.int().min(0),
  /** How many of them have a claim to settle or hours to confirm, and wait until they have not. */
  unsettled: z.int().min(0),
});

export type Keeping = z.infer<typeof keepingSchema>;

/**
 * What a new organisation starts from, until it changes them. None is
 * special to the code. No requirement names a country's own check: an
 * organisation adds the levels it uses.
 */
export const suggestedSettings: SettingsInput = {
  rules: {
    intro: '',
    hoursNeedConfirming: true,
    leadConfirmsHours: false,
    ownMoves: false,
    cancelNoticeHours: 24,
    remindDays: 30,
    takesExpenses: true,
    emailsVolunteers: true,
    keepYears: null,
  },
  stages: [
    {
      id: null,
      name: 'Applied',
      kind: 'applying',
      gate: 'none',
      portalWords: 'We have your application and will be in touch.',
    },
    {
      id: null,
      name: 'Getting to know you',
      kind: 'applying',
      gate: 'none',
      portalWords: 'We are arranging a chat with you about the role.',
    },
    {
      id: null,
      name: 'References and checks',
      kind: 'applying',
      gate: 'none',
      portalWords: 'We are taking up references and any checks the role needs.',
    },
    {
      id: null,
      name: 'Active',
      kind: 'active',
      gate: 'warn',
      portalWords: 'You are volunteering.',
    },
    {
      id: null,
      name: 'Taking a break',
      kind: 'paused',
      gate: 'none',
      portalWords: 'You are taking a break from this role.',
    },
    { id: null, name: 'Finished', kind: 'ended', gate: 'none', portalWords: 'This has finished.' },
    {
      id: null,
      name: 'Not taken on',
      kind: 'ended',
      gate: 'none',
      portalWords: 'We have not taken this further.',
    },
  ],
  requirements: [
    {
      id: null,
      name: 'Reference',
      kind: 'reference',
      guidance: 'From someone who has known them for at least two years and is not family.',
      levels: [],
      quantity: 2,
      validMonths: null,
    },
    {
      id: null,
      name: 'Criminal record check',
      kind: 'check',
      guidance:
        'Look at the certificate, then record that you saw it, its level and its date. Do not keep a copy or write down what it says.',
      levels: ['Basic', 'Standard', 'Enhanced', 'Enhanced with barred lists'],
      quantity: 1,
      validMonths: 36,
    },
    {
      id: null,
      name: 'Safeguarding training',
      kind: 'training',
      guidance: '',
      levels: [],
      quantity: 1,
      validMonths: 24,
    },
    {
      id: null,
      name: 'Volunteer agreement',
      kind: 'agreement',
      guidance: '',
      levels: [],
      quantity: 1,
      validMonths: null,
    },
  ],
  lists: [
    { id: null, list: 'expense_kind', name: 'Mileage', unit: 'mile', rateMinor: 45 },
    { id: null, list: 'expense_kind', name: 'Public transport', unit: '', rateMinor: null },
    { id: null, list: 'expense_kind', name: 'Parking', unit: '', rateMinor: null },
    { id: null, list: 'expense_kind', name: 'Meals', unit: '', rateMinor: null },
    { id: null, list: 'expense_kind', name: 'Materials', unit: '', rateMinor: null },
    { id: null, list: 'leaving_reason', name: 'Moved away', unit: '', rateMinor: null },
    { id: null, list: 'leaving_reason', name: 'Work or study', unit: '', rateMinor: null },
    { id: null, list: 'leaving_reason', name: 'Health or caring', unit: '', rateMinor: null },
    { id: null, list: 'leaving_reason', name: 'The role ended', unit: '', rateMinor: null },
    { id: null, list: 'leaving_reason', name: 'Another reason', unit: '', rateMinor: null },
    { id: null, list: 'thanks_kind', name: 'Message', unit: '', rateMinor: null },
    { id: null, list: 'thanks_kind', name: 'Card or letter', unit: '', rateMinor: null },
    { id: null, list: 'thanks_kind', name: 'Long service', unit: '', rateMinor: null },
  ],
};
