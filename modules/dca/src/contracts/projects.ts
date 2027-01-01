// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Projects: a charity's own work, with who does it, when, with whom and for
// how much. A project is closed, never deleted, and a closed one changes
// only to open again.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { currencyTotalsSchema, projectFiguresSchema } from './figures.ts';
import { dcaMessages, says } from './messages.ts';
import {
  amount,
  day,
  dateSchema,
  inOrder,
  issueOf,
  keyOf,
  line,
  optionalLine,
  pageSchema,
  paragraphs,
  REFERENCE_PATTERN,
  searchSchema,
  shaped,
  timestampSchema,
} from './schemas.ts';
import { phases } from './settings.ts';

export const PROJECTS_PAGE_SIZE = 25;
export const COSTS_PAGE_SIZE = 10;
export const MAX_BUDGET_LINES = 200;

export const projectInputSchema = z
  .strictObject({
    reference: shaped(REFERENCE_PATTERN, dcaMessages.reference),
    name: line(200, dcaMessages.projectName),
    summary: paragraphs(4000),
    kindKey: keyOf(dcaMessages.kind),
    stageKey: keyOf(dcaMessages.stage),
    /** The charitable activity it is reported under. */
    activityKey: keyOf(dcaMessages.activity).nullable(),
    leadId: idSchema.nullable(),
    startsOn: day(dcaMessages.startsOn).nullable(),
    endsOn: day(dcaMessages.endsOn).nullable(),
    currency: currencySchema,
    /** The Impact frameworks its outcomes are reported against. */
    frameworkIds: z
      .array(idSchema)
      .max(10, says(dcaMessages.frameworks))
      .refine((ids) => new Set(ids).size === ids.length, says(dcaMessages.frameworks)),
  })
  .superRefine(({ startsOn, endsOn }, ctx) => {
    if (!inOrder(startsOn, endsOn)) {
      ctx.addIssue({ code: 'custom', path: ['endsOn'], ...issueOf(dcaMessages.endsOn) });
    }
  });

export type ProjectInput = z.infer<typeof projectInputSchema>;

/** One of the organisation's words on a record: its key, and the word as it is now. */
export const keyedSchema = z.object({ key: z.string(), label: z.string() });

export type Keyed = z.infer<typeof keyedSchema>;

export const staffSchema = z.object({ membershipId: idSchema, name: z.string().nullable() });

export type Staff = z.infer<typeof staffSchema>;

export const namedPartySchema = z.object({ id: idSchema, name: z.string() });

export type NamedParty = z.infer<typeof namedPartySchema>;

const nextMilestone = z.object({ name: z.string(), dueOn: dateSchema, late: z.boolean() });

/** A project as a list shows it. */
export const projectRowSchema = z.object({
  id: idSchema,
  reference: z.string(),
  name: z.string(),
  kind: keyedSchema,
  stage: keyedSchema.extend({ phase: z.enum(phases) }),
  activity: keyedSchema.nullable(),
  lead: staffSchema.nullable(),
  startsOn: dateSchema.nullable(),
  endsOn: dateSchema.nullable(),
  currency: currencySchema,
  figures: projectFiguresSchema,
  /** The next milestone not yet reached, or the latest one missed. */
  next: nextMilestone.nullable(),
  milestonesLate: z.int(),
  closedAt: timestampSchema.nullable(),
});

export type ProjectRow = z.infer<typeof projectRowSchema>;

export const projectShows = [
  'open',
  'mine',
  'late',
  'over',
  'unbudgeted',
  'unreported',
  'closed',
  'all',
] as const;

export type ProjectShow = (typeof projectShows)[number];

export const projectShowLabels: Readonly<Record<ProjectShow, string>> = {
  open: 'Open projects',
  mine: 'Projects I lead or work on',
  late: 'A milestone is late',
  over: 'Over budget',
  unbudgeted: 'No budget',
  unreported: 'No charitable activity chosen',
  closed: 'Closed projects',
  all: 'Every project',
};

export const projectQuerySchema = z.strictObject({
  q: searchSchema,
  show: z.enum(projectShows).default('open'),
  stage: z.string().max(40).default(''),
  kind: z.string().max(40).default(''),
  activity: z.string().max(40).default(''),
  page: pageSchema,
});

export type ProjectQuery = z.input<typeof projectQuerySchema>;

/** By name. `totals` counts every project the filter found, one for each currency. */
export const projectListSchema = z.object({
  projects: z.array(projectRowSchema),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
  totals: z.array(currencyTotalsSchema),
});

export type ProjectList = z.infer<typeof projectListSchema>;

export const milestoneInputSchema = z.strictObject({
  name: line(200, dcaMessages.milestoneName),
  dueOn: day(dcaMessages.milestoneDue),
  doneOn: day(dcaMessages.milestoneDone).nullable(),
  note: paragraphs(2000),
});

export type MilestoneInput = z.infer<typeof milestoneInputSchema>;

export const milestoneSchema = z.object({
  id: idSchema,
  name: z.string(),
  dueOn: dateSchema,
  doneOn: dateSchema.nullable(),
  note: z.string(),
  late: z.boolean(),
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
});

export type Milestone = z.infer<typeof milestoneSchema>;

const onProject = {
  roleKey: keyOf(dcaMessages.role),
  fromOn: day(dcaMessages.startsOn).nullable(),
  toOn: day(dcaMessages.endsOn).nullable(),
};

const ordered = {
  ...says(dcaMessages.endsOn),
  path: ['toOn'],
};

export const teamInputSchema = z
  .strictObject({ membershipId: idSchema, ...onProject })
  .refine(({ fromOn, toOn }) => inOrder(fromOn, toOn), ordered);

export type TeamInput = z.infer<typeof teamInputSchema>;

export const teamMemberSchema = z.object({
  id: idSchema,
  member: staffSchema,
  role: keyedSchema,
  fromOn: dateSchema.nullable(),
  toOn: dateSchema.nullable(),
});

export type TeamMember = z.infer<typeof teamMemberSchema>;

export const partnerInputSchema = z
  .strictObject({ partyId: idSchema, note: paragraphs(2000), ...onProject })
  .refine(({ fromOn, toOn }) => inOrder(fromOn, toOn), ordered);

export type PartnerInput = z.infer<typeof partnerInputSchema>;

export const partnerSchema = z.object({
  id: idSchema,
  party: namedPartySchema,
  role: keyedSchema,
  note: z.string(),
  fromOn: dateSchema.nullable(),
  toOn: dateSchema.nullable(),
});

export type Partner = z.infer<typeof partnerSchema>;

/** The whole budget: a line left out is taken away. */
export const budgetInputSchema = z.strictObject({
  lines: z
    .array(
      z.strictObject({
        categoryKey: keyOf(dcaMessages.category),
        description: optionalLine(200),
        amountMinor: amount(dcaMessages.amount),
      }),
    )
    .max(MAX_BUDGET_LINES, says(dcaMessages.budgetLimit)),
});

export type BudgetInput = z.infer<typeof budgetInputSchema>;

export const budgetLineSchema = z.object({
  id: idSchema,
  category: keyedSchema,
  description: z.string(),
  amountMinor: z.int(),
});

export type BudgetLine = z.infer<typeof budgetLineSchema>;

export const categoryFiguresSchema = z.object({
  category: keyedSchema,
  figures: projectFiguresSchema,
});

export type CategoryFigures = z.infer<typeof categoryFiguresSchema>;

export const documentSchema = z.object({
  id: idSchema,
  title: z.string(),
  fileId: idSchema,
  fileName: z.string(),
  bytes: z.int(),
  addedBy: z.string().nullable(),
  addedAt: timestampSchema,
});

export type ProjectDocument = z.infer<typeof documentSchema>;

/** Keeps an uploaded file with a project, or with one purchase or contract of it. */
export const documentInputSchema = z
  .strictObject({
    fileId: idSchema,
    title: line(200, dcaMessages.documentTitle),
    purchaseId: idSchema.nullable(),
    contractId: idSchema.nullable(),
  })
  .refine(
    ({ purchaseId, contractId }) => purchaseId === null || contractId === null,
    says(dcaMessages.document),
  );

export type DocumentInput = z.infer<typeof documentInputSchema>;

/** The documents kept in one place, newest first. */
export const documentListSchema = z.object({ documents: z.array(documentSchema) });

export type DocumentList = z.infer<typeof documentListSchema>;

export const projectMonthSchema = z.object({
  /** `YYYY-MM`. */
  month: z.string(),
  spentMinor: z.int(),
  promisedMinor: z.int(),
});

export type ProjectMonth = z.infer<typeof projectMonthSchema>;

export const projectSchema = projectRowSchema.extend({
  summary: z.string(),
  closeNote: z.string(),
  /** Those named on it that Impact still has. */
  frameworks: z.array(z.object({ id: idSchema, name: z.string() })),
  frameworkIds: z.array(idSchema),
  milestones: z.array(milestoneSchema),
  team: z.array(teamMemberSchema),
  partners: z.array(partnerSchema),
  budget: z.array(budgetLineSchema),
  /** When the budget was last saved, which the next save sends back (ADR 0089). Null before the first. */
  budgetSetAt: timestampSchema.nullable(),
  categories: z.array(categoryFiguresSchema),
  months: z.array(projectMonthSchema),
  documents: z.array(documentSchema),
  /** What it buys and the contracts under it, for the page's own summary. */
  counts: z.object({ purchases: z.int(), contracts: z.int(), costs: z.int(), support: z.int() }),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export type Project = z.infer<typeof projectSchema>;

export const closeProjectSchema = z.strictObject({ note: paragraphs(4000) });

export const costInputSchema = z.strictObject({
  categoryKey: keyOf(dcaMessages.category),
  description: line(200, dcaMessages.costDescription),
  spentOn: day(dcaMessages.costDate),
  amountMinor: amount(dcaMessages.amount),
  /** What the accounts know it by. */
  reference: shaped(REFERENCE_PATTERN, dcaMessages.reference).nullable(),
});

export type CostInput = z.infer<typeof costInputSchema>;

export const costSchema = z.object({
  id: idSchema,
  category: keyedSchema,
  description: z.string(),
  spentOn: dateSchema,
  amountMinor: z.int(),
  reference: z.string().nullable(),
  recordedBy: z.string().nullable(),
  /** Taken out as recorded in error, and counted in no figure. */
  voided: z.boolean(),
});

export type Cost = z.infer<typeof costSchema>;

export const costQuerySchema = z.strictObject({
  q: searchSchema,
  category: z.string().max(40).default(''),
  page: pageSchema,
});

export type CostQuery = z.input<typeof costQuerySchema>;

/** Latest first. */
export const costListSchema = z.object({
  costs: z.array(costSchema),
  currency: currencySchema,
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
});

export type CostList = z.infer<typeof costListSchema>;

/** What a form about a project can offer to choose from. */
export const dcaChoicesSchema = z.object({
  staff: z.array(staffSchema),
  currencies: z.array(currencySchema),
  /** Impact's frameworks that are in use; none where Impact is off. */
  frameworks: z.array(z.object({ id: idSchema, name: z.string() })),
  /** The programmes grants are made under; none where the grant tool is off. */
  programmes: z.array(z.object({ id: idSchema, title: z.string() })),
  /** The next reference free, in the shape of the last one given. */
  nextReference: z.string(),
  /** Whether Payments is on, so a contract's payments can be asked for there. */
  payments: z.boolean(),
  /** Whether Fund Accounting is on, so a project can draw on funds. */
  funds: z.boolean(),
});

export type DcaChoices = z.infer<typeof dcaChoicesSchema>;

/** A short list to choose a project from, by name. */
export const projectChoicesSchema = z.object({
  projects: z.array(
    z.object({ id: idSchema, reference: z.string(), name: z.string(), currency: currencySchema }),
  ),
});

export type ProjectChoices = z.infer<typeof projectChoicesSchema>;
