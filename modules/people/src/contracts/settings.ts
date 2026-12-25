// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How an organisation recruits, saved as one document: its words to
// candidates, its rules for approval, blind shortlisting and scoring, how
// long it keeps a record, its stages, and its own lists. Everything here is
// the organisation's to name and change. The code reads a stage's kind,
// never its name.

import { idSchema } from '@pixel-scientists/domain';
import { monitoringQuestions } from '@pixel-scientists/domain/forms';
import { LANGUAGE } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { peopleMessages, says } from './messages.ts';
import { choice, line, optionalLine, paragraphs, timestampSchema } from './schemas.ts';

/** What a stage means to the code. While someone is at a `sift` stage the panel shortlists them. */
export const stageKinds = [
  'sift',
  'interview',
  'offer',
  'hired',
  'unsuccessful',
  'withdrawn',
] as const;

export type StageKind = (typeof stageKinds)[number];

/** The kinds that end an application. */
export const endedKinds: readonly StageKind[] = ['hired', 'unsuccessful', 'withdrawn'];

/** The kinds an organisation cannot do without. */
const neededKinds: readonly StageKind[] = ['sift', 'offer', 'hired', 'unsuccessful', 'withdrawn'];

export const listNames = [
  'contract',
  'heard',
  'reason',
  'offer_check',
  'document',
  'reference',
] as const;

export type ListName = (typeof listNames)[number];

export const MAX_STAGES = 20;
export const MAX_LIST_ITEMS = 150;
export const MIN_SCORES = 2;
export const MAX_SCORES = 11;

/** Null for one being added; an id the organisation already has keeps its history. */
const ownId = idSchema.nullable();

export const stageInputSchema = z.strictObject({
  id: ownId,
  name: line(60, peopleMessages.stageName),
  kind: choice(stageKinds, peopleMessages.stageKind),
  /** What a candidate at this stage reads on the portal. Empty shows the stage's name. */
  portalWords: optionalLine(300),
});

export type StageInput = z.infer<typeof stageInputSchema>;

export const listItemInputSchema = z.strictObject({
  id: ownId,
  list: choice(listNames, peopleMessages.list),
  name: line(100, peopleMessages.itemName),
});

export type ListItemInput = z.infer<typeof listItemInputSchema>;

const whole = (min: number, max: number, message: Parameters<typeof says>[0]) =>
  z.int(says(message)).min(min, says(message)).max(max, says(message));

export const scorersSchema = whole(1, 10, peopleMessages.scorers);

export const rulesSchema = z.strictObject({
  /** What anyone reads above the open jobs on the portal. */
  intro: paragraphs(2000),
  needsApproval: z.boolean(),
  /** Whether a new vacancy hides who candidates are while the panel shortlists. */
  blind: z.boolean(),
  scorersNeeded: scorersSchema,
  /** What each score means, from 0 up. */
  scoreWords: z
    .array(line(60, peopleMessages.scoreWords))
    .min(MIN_SCORES, says(peopleMessages.scoreWords))
    .max(MAX_SCORES, says(peopleMessages.scoreWords)),
  /** Months after an application ends that its record is deleted, for those not hired and hired. */
  keepMonths: whole(1, 36, peopleMessages.keepMonths),
  keepHiredMonths: whole(1, 84, peopleMessages.keepHiredMonths),
  emailsCandidates: z.boolean(),
  /** Which equality monitoring questions are asked, in order. None asks nothing. */
  monitoringQuestions: z
    .array(z.string())
    .max(20)
    .refine(
      (ids) => new Set(ids).size === ids.length && ids.every((id) => monitoringQuestions.has(id)),
      says(peopleMessages.monitoringQuestions),
    ),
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
    lists: z.array(listItemInputSchema).max(MAX_LIST_ITEMS),
  })
  .superRefine((input, ctx) => {
    if (neededKinds.some((kind) => !input.stages.some((stage) => stage.kind === kind))) {
      ctx.addIssue({
        code: 'custom',
        path: ['stages'],
        message: peopleMessages.stagesNeeded,
        params: says(peopleMessages.stagesNeeded).params,
      });
    }
    const once = (path: string, places: readonly { index: number; name: string }[]) => {
      const at = repeated(places.map(({ name }) => name));
      const place = places[at];
      if (place === undefined) return;
      ctx.addIssue({
        code: 'custom',
        path: [path, place.index, 'name'],
        message: peopleMessages.nameOnce,
        params: says(peopleMessages.nameOnce).params,
      });
    };
    once(
      'stages',
      input.stages.map(({ name }, index) => ({ index, name })),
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

export const stageSchema = z.object({
  id: idSchema,
  name: z.string(),
  kind: z.enum(stageKinds),
  portalWords: z.string(),
  /** How many candidates are at it now, for a warning before it is taken out of use. */
  candidates: z.int(),
});

export type Stage = z.infer<typeof stageSchema>;

export const listItemSchema = z.object({
  id: idSchema,
  list: z.enum(listNames),
  name: z.string(),
});

export type ListItem = z.infer<typeof listItemSchema>;

export const settingsSchema = z.object({
  /** When they were last saved, or null where nobody has saved any. */
  updatedAt: timestampSchema.nullable(),
  /** False until someone sets recruitment up; the rest then shows what Fairfold suggests. */
  setUp: z.boolean(),
  /** The organisation's own currency, which pay is in. */
  currency: z.string(),
  rules: rulesSchema,
  stages: z.array(stageSchema),
  lists: z.array(listItemSchema),
});

export type Settings = z.infer<typeof settingsSchema>;

const items = (list: ListName, ...names: string[]): ListItemInput[] =>
  names.map((name) => ({ id: null, list, name }));

/** What a new organisation starts from, until it changes them. None is special to the code. */
export const suggestedSettings: SettingsInput = {
  rules: {
    intro: '',
    needsApproval: true,
    blind: true,
    scorersNeeded: 2,
    scoreWords: [
      'No evidence',
      'Little evidence',
      'Some evidence',
      'Good evidence',
      'Strong evidence',
    ],
    keepMonths: 6,
    keepHiredMonths: 12,
    emailsCandidates: true,
    monitoringQuestions: [...monitoringQuestions.keys()],
  },
  stages: [
    {
      id: null,
      name: 'Shortlisting',
      kind: 'sift',
      portalWords: 'We have your application. We read every one after the closing date.',
    },
    {
      id: null,
      name: 'Interview',
      kind: 'interview',
      portalWords: 'We would like to interview you.',
    },
    {
      id: null,
      name: 'Offer',
      kind: 'offer',
      portalWords: 'We would like to offer you the job.',
    },
    { id: null, name: 'Hired', kind: 'hired', portalWords: 'You got the job.' },
    {
      id: null,
      name: 'Not shortlisted',
      kind: 'unsuccessful',
      portalWords: 'We are not taking your application further. Thank you for applying.',
    },
    {
      id: null,
      name: 'Not appointed',
      kind: 'unsuccessful',
      portalWords: 'We have not offered you the job. Thank you for coming to an interview.',
    },
    {
      id: null,
      name: 'Withdrawn',
      kind: 'withdrawn',
      portalWords: 'You withdrew your application.',
    },
  ],
  lists: [
    ...items('contract', 'Permanent', 'Fixed term', 'Sessional', 'Secondment', 'Apprenticeship'),
    ...items(
      'heard',
      'Our website',
      'A jobs website',
      'Social media',
      'Someone who works here',
      'A newsletter or mailing list',
      'Another way',
    ),
    ...items(
      'reason',
      'Did not show the essential criteria',
      'Others showed the criteria more strongly',
      'Did not come to the interview',
      'Did not pass a check before starting',
      'The post was not filled',
    ),
    ...items('offer_check', 'Right to work', 'Two references', 'Criminal record check'),
    ...items('document', 'CV', 'Covering letter'),
    ...items(
      'reference',
      'How do you know them, and for how long?',
      'What was their role, and what were they responsible for?',
      'What did they do well?',
      'Where would they need support from us?',
      'Would you work with them again?',
      'Is there anything else we should know?',
    ),
  ],
};
